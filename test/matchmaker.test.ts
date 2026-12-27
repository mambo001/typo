import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { EMPTY_ROOM_GRACE_MS, MAX_ACTIVE_ROOMS, MAX_PLAYERS, PUBLIC_WAIT_MS } from '../shared/protocol.ts'
import { matchmakerStub, roomStub } from '../worker/index.ts'
import { call, clearRooms, connect, newGuest } from './helpers.ts'

beforeEach(clearRooms)

const post = (path: string, cookie: string) => call(path, { method: 'POST', headers: { cookie } })

async function roomFrom(path: string, cookie: string): Promise<string> {
  const res = await post(path, cookie)
  expect(res.status).toBe(200)
  return (await res.json<{ roomId: string }>()).roomId
}
const quickRace = (cookie: string) => roomFrom('/api/quick-race', cookie)
const createRoom = (cookie: string) => roomFrom('/api/rooms', cookie)

// Makes every tracked room look like it emptied out long ago.
async function ageEmptyRooms(): Promise<void> {
  await runInDurableObject(matchmakerStub(env), (instance) => {
    const { rooms } = instance as unknown as { rooms: Record<string, { emptySince: number | null }> }
    for (const room of Object.values(rooms)) {
      if (room.emptySince !== null) room.emptySince -= EMPTY_ROOM_GRACE_MS + 1000
    }
  })
}

describe('matchmaking', () => {
  it('puts players in the same public room until it fills', async () => {
    const guests = await Promise.all(Array.from({ length: MAX_PLAYERS + 1 }, () => newGuest()))
    const rooms = []
    for (const g of guests) rooms.push(await quickRace(g.cookie))

    expect(rooms[0]).toMatch(/^pub-[a-z0-9]{12}$/)
    expect(new Set(rooms.slice(0, MAX_PLAYERS)).size).toBe(1)
    expect(rooms[MAX_PLAYERS]).toMatch(/^pub-[a-z0-9]{12}$/)
    expect(rooms[MAX_PLAYERS]).not.toBe(rooms[0])
  })

  it('opens a new room once the current one starts its countdown', async () => {
    const a = await newGuest()
    const b = await newGuest()
    const c = await newGuest()
    const first = await quickRace(a.cookie)
    expect(await quickRace(b.cookie)).toBe(first)

    const sa = await connect(first, a.cookie)
    const sb = await connect(first, b.cookie)
    expect((await sb.nextState((s) => s.players.length === 2)).kind).toBe('public')

    // Fire the lobby timer early by moving its deadline into the past.
    await runInDurableObject(roomStub(env, first), (instance) => {
      const room = (instance as unknown as { room: { lobbyEndsAt: number } }).room
      room.lobbyEndsAt = Date.now() - 1
    })
    expect(await runDurableObjectAlarm(roomStub(env, first))).toBe(true)
    await sa.nextState((s) => s.phase === 'countdown')

    const next = await quickRace(c.cookie)
    expect(next).toMatch(/^pub-[a-z0-9]{12}$/)
    expect(next).not.toBe(first)
  })
})

describe('room cap', () => {
  it('refuses new rooms of either kind once every slot is taken', async () => {
    const guests = await Promise.all(Array.from({ length: MAX_ACTIVE_ROOMS + 1 }, () => newGuest()))
    for (const g of guests.slice(0, MAX_ACTIVE_ROOMS)) await createRoom(g.cookie)
    expect(await matchmakerStub(env).activeRooms()).toBe(MAX_ACTIVE_ROOMS)

    const extra = guests[MAX_ACTIVE_ROOMS]
    const privateRes = await post('/api/rooms', extra.cookie)
    expect(privateRes.status).toBe(503)
    expect(await privateRes.json()).toEqual({ error: 'rooms_full' })
    expect((await post('/api/quick-race', extra.cookie)).status).toBe(503)
  })

  it('gives a player their existing room back instead of a second one', async () => {
    const a = await newGuest()
    const first = await createRoom(a.cookie)
    expect(await createRoom(a.cookie)).toBe(first)
    expect(await matchmakerStub(env).activeRooms()).toBe(1)
  })

  it('reclaims rooms that have sat empty, but not ones in use', async () => {
    const guests = await Promise.all(Array.from({ length: MAX_ACTIVE_ROOMS + 1 }, () => newGuest()))
    const rooms = []
    for (const g of guests.slice(0, MAX_ACTIVE_ROOMS)) rooms.push(await createRoom(g.cookie))
    const occupied = await connect(rooms[0], guests[0].cookie)
    await occupied.nextState()

    await ageEmptyRooms()
    const fresh = await createRoom(guests[MAX_ACTIVE_ROOMS].cookie)
    expect(rooms).not.toContain(fresh)

    // The two abandoned rooms are gone for good; the occupied one survives.
    expect(await matchmakerStub(env).activeRooms()).toBe(2)
    expect((await call(`/api/rooms/${rooms[1]}`)).status).toBe(404)
    expect((await call(`/api/rooms/${rooms[0]}`)).status).toBe(200)
  })

  it('starts the empty-room clock when the last player leaves', async () => {
    const a = await newGuest()
    const roomId = await createRoom(a.cookie)
    const sa = await connect(roomId, a.cookie)
    await sa.nextState()
    await ageEmptyRooms()
    // Occupied, so ageing does nothing and the slot is still held.
    const b = await newGuest()
    await createRoom(b.cookie)
    expect(await matchmakerStub(env).activeRooms()).toBe(2)

    sa.ws.close(1000, 'bye')
    await roomStub(env, roomId).info()
    await ageEmptyRooms()
    const c = await newGuest()
    await createRoom(c.cookie)
    expect((await call(`/api/rooms/${roomId}`)).status).toBe(404)
  })
})

interface RoomClocks {
  phase: string
  lobbyEndsAt: number | null
  idleAt: number | null
  closeAt: number | null
  startsAt: number | null
}

// Moves some of a room's deadlines into the past, then fires its alarm.
async function expire(roomId: string, ...clocks: ('lobbyEndsAt' | 'idleAt' | 'closeAt')[]): Promise<void> {
  await runInDurableObject(roomStub(env, roomId), (instance) => {
    const { room } = instance as unknown as { room: RoomClocks }
    for (const clock of clocks) {
      expect(room[clock], clock).toBeTypeOf('number')
      room[clock] = Date.now() - 1
    }
  })
  expect(await runDurableObjectAlarm(roomStub(env, roomId))).toBe(true)
}

const alarmOf = (roomId: string) => runInDurableObject(roomStub(env, roomId), (_, ctx) => ctx.storage.getAlarm())

// Joins a quick race and takes it as far as the countdown.
async function startQuickRace(cookie: string) {
  const roomId = await quickRace(cookie)
  const socket = await connect(roomId, cookie)
  await socket.nextState()
  await expire(roomId, 'lobbyEndsAt')
  await socket.nextState((s) => s.phase === 'countdown')
  return { roomId, socket }
}

describe('quick race slots', () => {
  it('frees a started room soon after everyone leaves, so one player cannot fill the cap', async () => {
    const a = await newGuest()
    for (let i = 0; i < MAX_ACTIVE_ROOMS + 1; i++) {
      const { roomId, socket } = await startQuickRace(a.cookie)
      socket.ws.close(1000, 'left')
      await roomStub(env, roomId).info()
      expect((await alarmOf(roomId))! - Date.now()).toBeLessThan(PUBLIC_WAIT_MS)
      await expire(roomId, 'closeAt')
      expect(await matchmakerStub(env).activeRooms()).toBe(0)
    }
  })

  it('keeps the room for a player who comes straight back', async () => {
    const a = await newGuest()
    const { roomId, socket } = await startQuickRace(a.cookie)
    socket.ws.close(1000, 'reload')
    await roomStub(env, roomId).info()

    const back = await connect(roomId, a.cookie)
    expect((await back.nextState()).players).toHaveLength(1)
    const { closeAt, startsAt } = await runInDurableObject(
      roomStub(env, roomId),
      (instance) => (instance as unknown as { room: RoomClocks }).room,
    )
    expect(closeAt).toBeNull()
    // The race deadline took the alarm back.
    expect(await alarmOf(roomId)).toBe(startsAt)
  })

  it('counts a player once however often they ask', async () => {
    const a = await newGuest()
    const rooms = new Set<string>()
    for (let i = 0; i < MAX_PLAYERS + 2; i++) rooms.add(await quickRace(a.cookie))
    expect(rooms.size).toBe(1)
  })

  it('does not lose the slot of a lobby whose sockets vanished', async () => {
    const a = await newGuest()
    const roomId = await quickRace(a.cookie)
    const socket = await connect(roomId, a.cookie)
    await socket.nextState()
    await evictDurableObject(roomStub(env, roomId), { webSockets: 'close' })

    await expire(roomId, 'lobbyEndsAt')
    // Closes by itself in the end, even if nobody ever asks for a room again.
    expect(await alarmOf(roomId)).not.toBeNull()
    // And is reclaimed after the usual grace period if somebody does.
    await ageEmptyRooms()
    await createRoom((await newGuest()).cookie)
    expect((await call(`/api/rooms/${roomId}`)).status).toBe(404)
  })

  it('closes an abandoned lobby on the idle timer', async () => {
    const roomId = await quickRace((await newGuest()).cookie)
    await expire(roomId, 'idleAt')
    expect(await matchmakerStub(env).activeRooms()).toBe(0)
  })

  it('gives someone joining an old lobby a fresh idle timer', async () => {
    const a = await newGuest()
    const roomId = await quickRace(a.cookie)
    await runInDurableObject(roomStub(env, roomId), (instance) => {
      ;(instance as unknown as { room: RoomClocks }).room.idleAt = Date.now() + 1000
    })
    await (await connect(roomId, a.cookie)).nextState()
    const { idleAt, lobbyEndsAt } = await runInDurableObject(
      roomStub(env, roomId),
      (instance) => (instance as unknown as { room: RoomClocks }).room,
    )
    expect(idleAt).toBeGreaterThan(lobbyEndsAt!)
  })

  it('recovers slots whose room never reported being empty', async () => {
    for (let i = 0; i < MAX_ACTIVE_ROOMS; i++) await createRoom((await newGuest()).cookie)
    await runInDurableObject(matchmakerStub(env), (instance) => {
      const { rooms } = instance as unknown as { rooms: Record<string, { emptySince: number | null }> }
      for (const room of Object.values(rooms)) room.emptySince = null
    })
    const { cookie } = await newGuest()
    expect((await post('/api/rooms', cookie)).status).toBe(503)
    await ageEmptyRooms()
    expect((await post('/api/rooms', cookie)).status).toBe(200)
  })
})
