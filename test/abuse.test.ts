import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { CLOSE_IDLE, ROOM_IDLE_MS } from '../shared/protocol.ts'
import { matchmakerStub, roomStub } from '../worker/index.ts'
import { call, clearRooms, connect, newGuest } from './helpers.ts'

beforeEach(clearRooms)

async function createRoom(cookie: string): Promise<string> {
  const res = await call('/api/rooms', { method: 'POST', headers: { cookie } })
  return (await res.json<{ roomId: string }>()).roomId
}

// The limiter counts in fixed one-minute windows, so a run that happens to
// straddle a window boundary sees the count reset. Each attempt uses fresh
// addresses, and a retry lands safely inside the new window.
const freshIp = () => `ip-${crypto.randomUUID()}`

describe('rate limits', { retry: 2 }, () => {
  it('stops one address from minting guests without limit', async () => {
    const from = (ip: string) => call('/api/me', { headers: { 'CF-Connecting-IP': ip } })
    const statuses = []
    const ip = freshIp()
    for (let i = 0; i < 25; i++) statuses.push((await from(ip)).status)
    expect(statuses.filter((s) => s === 200)).toHaveLength(20)
    expect(statuses.slice(20)).toEqual([429, 429, 429, 429, 429])
    // Other visitors are unaffected.
    expect((await from(freshIp())).status).toBe(200)
  })

  it('does not charge returning players for a new guest', async () => {
    const { cookie } = await newGuest()
    const headers = { cookie, 'CF-Connecting-IP': freshIp() }
    for (let i = 0; i < 30; i++) expect((await call('/api/me', { headers })).status).toBe(200)
  })

  it('caps total API calls from one address', async () => {
    const { cookie } = await newGuest()
    const headers = { cookie, 'CF-Connecting-IP': freshIp() }
    const statuses = []
    for (let i = 0; i < 125; i++) statuses.push((await call('/api/health', { headers })).status)
    expect(statuses.filter((s) => s === 200)).toHaveLength(120)
    expect(statuses.at(-1)).toBe(429)
  })
})

describe('idle rooms', () => {
  it('shuts down a lobby nobody starts and frees its slot', async () => {
    const a = await newGuest()
    const roomId = await createRoom(a.cookie)
    const sa = await connect(roomId, a.cookie)
    await sa.nextState()

    await runInDurableObject(roomStub(env, roomId), (instance) => {
      const room = (instance as unknown as { room: { idleAt: number } }).room
      room.idleAt -= ROOM_IDLE_MS + 1000
    })
    expect(await runDurableObjectAlarm(roomStub(env, roomId))).toBe(true)

    expect(await sa.closed).toBe(CLOSE_IDLE)
    expect(sa.messages.at(-1)).toEqual({ t: 'refused', code: CLOSE_IDLE })
    expect(await matchmakerStub(env).activeRooms()).toBe(0)
    expect((await call(`/api/rooms/${roomId}`)).status).toBe(404)
  })
})

describe('message floods', () => {
  it('drops a socket that sends far more than a real client would', async () => {
    const a = await newGuest()
    const roomId = await createRoom(a.cookie)
    const sa = await connect(roomId, a.cookie)
    await sa.nextState()
    for (let i = 0; i < 80; i++) sa.send({ t: 'progress', pos: 0, errors: 0 })
    expect(await sa.closed).toBe(1008)
  })

  it('drops a socket that sends an oversized message', async () => {
    const a = await newGuest()
    const roomId = await createRoom(a.cookie)
    const sa = await connect(roomId, a.cookie)
    await sa.nextState()
    sa.ws.send('x'.repeat(5000))
    expect(await sa.closed).toBe(1008)
  })
})
