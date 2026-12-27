import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  CLOSE_REPLACED,
  CLOSE_ROOM_FULL,
  CLOSE_ROOM_LOCKED,
  MAX_PLAYERS,
  type ServerMessage,
} from '../shared/protocol.ts'
import { randomCode } from '../worker/ids.ts'
import { roomStub } from '../worker/index.ts'
import type { RaceRoom } from '../worker/race-room.ts'
import { call, clearRooms, connect, newGuest, type TestSocket } from './helpers.ts'

beforeEach(clearRooms)

type ErrorMessage = Extract<ServerMessage, { t: 'error' }>
const isError = (m: ServerMessage): m is ErrorMessage => m.t === 'error'

async function createRoom(cookie: string): Promise<string> {
  const res = await call('/api/rooms', { method: 'POST', headers: { cookie } })
  return (await res.json<{ roomId: string }>()).roomId
}

async function createPublicRoom(): Promise<string> {
  const roomId = `pub-${randomCode(12)}`
  await roomStub(env, roomId).init(roomId, 'public')
  return roomId
}

// Shifts the room's clock so tests do not have to wait in real time.
async function rewind(roomId: string, ms: number): Promise<void> {
  await runInDurableObject(roomStub(env, roomId), (instance: RaceRoom) => {
    const room = (instance as unknown as { room: Record<string, number | null> }).room
    for (const key of ['startsAt', 'endsAt', 'lobbyEndsAt', 'idleAt']) {
      if (room[key] !== null) room[key] = (room[key] as number) - ms
    }
  })
}

async function startRace(roomId: string, host: TestSocket): Promise<number> {
  host.send({ t: 'start' })
  const countdown = await host.nextState((s) => s.phase === 'countdown')
  // Jump a minute past the start, plenty of time for an honest finish.
  await rewind(roomId, 64_000)
  return countdown.passage!.text.length
}

describe('private rooms', () => {
  it('reports unknown rooms as missing', async () => {
    const { cookie } = await newGuest()
    expect((await call('/api/rooms/zzzzzz')).status).toBe(404)
    expect((await call('/api/rooms/not-a-room')).status).toBe(404)
    const ws = await call('/api/rooms/zzzzzz/ws', { headers: { Upgrade: 'websocket', cookie } })
    expect(ws.status).toBe(404)
  })

  it('refuses sockets without a session or from another origin', async () => {
    const { cookie } = await newGuest()
    const roomId = await createRoom(cookie)
    const noSession = await call(`/api/rooms/${roomId}/ws`, { headers: { Upgrade: 'websocket' } })
    expect(noSession.status).toBe(401)
    const foreign = await call(`/api/rooms/${roomId}/ws`, {
      headers: { Upgrade: 'websocket', cookie, Origin: 'https://evil.example' },
    })
    expect(foreign.status).toBe(403)
  })

  it('runs a full race and saves the results', async () => {
    const a = await newGuest()
    const b = await newGuest()
    const roomId = await createRoom(a.cookie)
    const sa = await connect(roomId, a.cookie)
    const sb = await connect(roomId, b.cookie)

    const lobby = await sa.nextState((s) => s.players.length === 2)
    expect(lobby.phase).toBe('lobby')
    expect(lobby.hostId).toBe(a.me.id)
    expect(lobby.passage).toBeNull()

    sb.send({ t: 'start' })
    expect((await sb.next(isError)).code).toBe('not_host')

    sa.send({ t: 'start' })
    const countdown = await sb.nextState((s) => s.phase === 'countdown')
    const length = countdown.passage!.text.length
    expect(countdown.startsAt).toBeGreaterThan(countdown.serverNow)

    // Typing before the start is ignored.
    sa.send({ t: 'progress', pos: 3, errors: 0 })

    // Two seconds into the race nobody can have typed the whole passage.
    await rewind(roomId, 6000)
    sa.send({ t: 'progress', pos: length, errors: 0 })
    expect((await sa.next(isError)).code).toBe('not_allowed')
    expect((await sb.nextState((s) => s.phase === 'racing')).players.every((p) => p.pos === 0)).toBe(true)

    await rewind(roomId, 60_000)
    sb.send({ t: 'progress', pos: 10, errors: 1 })
    const progress = await sa.next((m): m is Extract<ServerMessage, { t: 'progress' }> => m.t === 'progress')
    expect(progress.players.find((p) => p.id === b.me.id)?.pos).toBe(10)

    sa.send({ t: 'progress', pos: length, errors: 0 })
    const afterA = await sb.nextState((s) => s.players.some((p) => p.finished))
    expect(afterA.phase).toBe('racing')
    expect(afterA.players.find((p) => p.id === a.me.id)).toMatchObject({ finished: true, place: 1, accuracy: 1 })

    sb.send({ t: 'progress', pos: length, errors: length })
    const done = await sa.nextState((s) => s.phase === 'finished')
    const pb = done.players.find((p) => p.id === b.me.id)!
    expect(pb).toMatchObject({ finished: true, place: 2, accuracy: 0.5 })
    expect(pb.wpm).toBeGreaterThan(0)

    // Results are written just after the final broadcast; flush the room first.
    await roomStub(env, roomId).info()
    const { results } = await env.DB.prepare(
      'SELECT player_id, place, kind, player_count FROM race_results WHERE player_id IN (?, ?) ORDER BY place',
    )
      .bind(a.me.id, b.me.id)
      .all()
    expect(results).toEqual([
      { player_id: a.me.id, place: 1, kind: 'private', player_count: 2 },
      { player_id: b.me.id, place: 2, kind: 'private', player_count: 2 },
    ])

    // The host can start another round, which clears the board.
    sb.send({ t: 'rematch' })
    expect((await sb.next(isError)).code).toBe('not_host')
    sa.send({ t: 'rematch' })
    const again = await sb.nextState((s) => s.phase === 'lobby')
    expect(again.passage).toBeNull()
    expect(again.players.map((p) => [p.pos, p.finished, p.place])).toEqual([
      [0, false, null],
      [0, false, null],
    ])
  })

  it('locks the room once a race is under way', async () => {
    const a = await newGuest()
    const late = await newGuest()
    const roomId = await createRoom(a.cookie)
    const sa = await connect(roomId, a.cookie)
    await startRace(roomId, sa)

    const sl = await connect(roomId, late.cookie)
    expect(await sl.closed).toBe(CLOSE_ROOM_LOCKED)
    expect(sl.messages).toEqual([{ t: 'refused', code: CLOSE_ROOM_LOCKED }])
    const state = await sa.nextState((s) => s.phase === 'racing')
    expect(state.players).toHaveLength(1)
  })

  it('turns away players when the room is full', async () => {
    const guests = await Promise.all(Array.from({ length: MAX_PLAYERS + 1 }, () => newGuest()))
    const roomId = await createRoom(guests[0].cookie)
    const sockets = []
    for (const g of guests.slice(0, MAX_PLAYERS)) sockets.push(await connect(roomId, g.cookie))
    await sockets[0].nextState((s) => s.players.length === MAX_PLAYERS)

    const extra = await connect(roomId, guests[MAX_PLAYERS].cookie)
    expect(await extra.closed).toBe(CLOSE_ROOM_FULL)
  })

  it('drops players who leave the lobby and passes the host on', async () => {
    const a = await newGuest()
    const b = await newGuest()
    const roomId = await createRoom(a.cookie)
    const sa = await connect(roomId, a.cookie)
    const sb = await connect(roomId, b.cookie)
    await sb.nextState((s) => s.players.length === 2)

    sa.ws.close(1000, 'bye')
    const after = await sb.nextState((s) => s.players.length === 1)
    expect(after.hostId).toBe(b.me.id)
    expect(after.players[0].id).toBe(b.me.id)
  })

  it('keeps a racer who drops and lets them reconnect', async () => {
    const a = await newGuest()
    const b = await newGuest()
    const roomId = await createRoom(a.cookie)
    const sa = await connect(roomId, a.cookie)
    const sb = await connect(roomId, b.cookie)
    await sa.nextState((s) => s.players.length === 2)
    const length = await startRace(roomId, sa)

    sb.send({ t: 'progress', pos: 20, errors: 0 })
    await sa.next((m): m is Extract<ServerMessage, { t: 'progress' }> => m.t === 'progress')
    sb.ws.close(1000, 'wifi')
    const dropped = await sa.nextState((s) => s.players.some((p) => !p.connected))
    expect(dropped.players.find((p) => p.id === b.me.id)).toMatchObject({ connected: false, pos: 20 })

    const sb2 = await connect(roomId, b.cookie)
    const back = await sb2.nextState()
    expect(back.phase).toBe('racing')
    expect(back.players.find((p) => p.id === b.me.id)).toMatchObject({ connected: true, pos: 20 })

    // A second tab for the same player takes over from the first.
    const sb3 = await connect(roomId, b.cookie)
    expect(await sb2.closed).toBe(CLOSE_REPLACED)
    sb3.send({ t: 'progress', pos: length, errors: 0 })
    expect((await sa.nextState((s) => s.players.some((p) => p.finished))).phase).toBe('racing')
  })

  it('ends the race at the deadline and does not record unfinished players', async () => {
    const a = await newGuest()
    const b = await newGuest()
    const roomId = await createRoom(a.cookie)
    const sa = await connect(roomId, a.cookie)
    const sb = await connect(roomId, b.cookie)
    await sa.nextState((s) => s.players.length === 2)
    const length = await startRace(roomId, sa)

    sa.send({ t: 'progress', pos: length, errors: 2 })
    await sb.nextState((s) => s.players.some((p) => p.finished))
    await rewind(roomId, 10 * 60_000)
    expect(await runDurableObjectAlarm(roomStub(env, roomId))).toBe(true)

    const done = await sb.nextState((s) => s.phase === 'finished')
    expect(done.players.find((p) => p.id === b.me.id)).toMatchObject({ finished: false, place: null })
    await roomStub(env, roomId).info()
    const saved = await env.DB.prepare('SELECT player_id FROM race_results WHERE player_id IN (?, ?)')
      .bind(a.me.id, b.me.id)
      .all()
    expect(saved.results).toEqual([{ player_id: a.me.id }])
  })

  it('rejects malformed messages', async () => {
    const a = await newGuest()
    const roomId = await createRoom(a.cookie)
    const sa = await connect(roomId, a.cookie)
    await sa.nextState()
    sa.ws.send('not json')
    expect((await sa.next(isError)).code).toBe('bad_message')
    sa.ws.send(JSON.stringify({ t: 'teleport' }))
    expect((await sa.next(isError)).code).toBe('bad_message')
  })
})

describe('public rooms', () => {
  it('starts on its own after the lobby wait, with no host controls', async () => {
    const a = await newGuest()
    const roomId = await createPublicRoom()
    const sa = await connect(roomId, a.cookie)
    const lobby = await sa.nextState()
    expect(lobby.kind).toBe('public')
    expect(lobby.lobbyEndsAt).toBeGreaterThan(lobby.serverNow)

    sa.send({ t: 'start' })
    expect((await sa.next(isError)).code).toBe('not_allowed')

    await rewind(roomId, 60_000)
    expect(await runDurableObjectAlarm(roomStub(env, roomId))).toBe(true)
    const countdown = await sa.nextState((s) => s.phase === 'countdown')
    expect(countdown.passage).not.toBeNull()
    expect(countdown.lobbyEndsAt).toBeNull()
  })

  it('starts immediately when the room fills up', async () => {
    const guests = await Promise.all(Array.from({ length: MAX_PLAYERS }, () => newGuest()))
    const roomId = await createPublicRoom()
    const sockets = []
    for (const g of guests) sockets.push(await connect(roomId, g.cookie))
    const state = await sockets[0].nextState((s) => s.phase === 'countdown')
    expect(state.players).toHaveLength(MAX_PLAYERS)
  })
})
