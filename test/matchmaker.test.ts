import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { MAX_PLAYERS, type RoomSnapshot } from '../shared/protocol.ts'
import { matchmakerStub, roomStub } from '../worker/index.ts'
import { call, connect, newGuest } from './helpers.ts'

async function quickRace(cookie: string): Promise<string> {
  const res = await call('/api/quick-race', { method: 'POST', headers: { cookie } })
  return (await res.json<{ roomId: string }>()).roomId
}

describe('matchmaking', () => {
  it('puts players in the same public room until it fills', async () => {
    const guests = await Promise.all(Array.from({ length: MAX_PLAYERS + 1 }, () => newGuest()))
    const rooms = []
    for (const g of guests) rooms.push(await quickRace(g.cookie))

    expect(rooms[0]).toMatch(/^pub-[a-z0-9]{12}$/)
    expect(new Set(rooms.slice(0, MAX_PLAYERS)).size).toBe(1)
    expect(rooms[MAX_PLAYERS]).not.toBe(rooms[0])
    // Leave a clean slate for the next test.
    await matchmakerStub(env).roomClosed(rooms[MAX_PLAYERS])
  })

  it('opens a new room once the current one starts its countdown', async () => {
    const a = await newGuest()
    const b = await newGuest()
    const c = await newGuest()
    const first = await quickRace(a.cookie)
    expect(await quickRace(b.cookie)).toBe(first)

    const sa = await connect(first, a.cookie)
    const sb = await connect(first, b.cookie)
    const lobby: RoomSnapshot = await sb.nextState((s) => s.players.length === 2)
    expect(lobby.kind).toBe('public')

    // Fire the lobby timer early by moving its deadline into the past.
    await runInDurableObject(roomStub(env, first), (instance) => {
      const room = (instance as unknown as { room: { lobbyEndsAt: number } }).room
      room.lobbyEndsAt = Date.now() - 1
    })
    expect(await runDurableObjectAlarm(roomStub(env, first))).toBe(true)
    await sa.nextState((s) => s.phase === 'countdown')

    const next = await quickRace(c.cookie)
    expect(next).not.toBe(first)
  })
})
