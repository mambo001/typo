import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { LeaderboardPeriod } from '../shared/protocol.ts'
import { cleanName } from '../shared/scoring.ts'
import { getLeaderboard, getProfile, renamePlayer } from './db.ts'
import { limitApi, limitCreate } from './limits.ts'
import type { Matchmaker } from './matchmaker.ts'
import type { RaceRoom } from './race-room.ts'
import { currentPlayer, ensurePlayer } from './session.ts'

const app = new Hono<{ Bindings: Env }>()

app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse()
  console.error(err)
  return c.json({ error: 'internal' }, 500)
})

app.use('/api/*', async (c, next) => {
  await limitApi(c)
  await next()
})

app.get('/api/health', (c) => c.json({ ok: true }))

app.get('/api/me', async (c) => c.json(await ensurePlayer(c)))

app.patch('/api/me', async (c) => {
  const me = await currentPlayer(c)
  if (!me) return c.json({ error: 'no_session' }, 401)
  const body = await c.req.json<{ name?: unknown }>().catch(() => ({ name: undefined }))
  const name = cleanName(body.name)
  if (!name) return c.json({ error: 'bad_name' }, 400)
  await renamePlayer(c.env.DB, me.id, name)
  return c.json({ id: me.id, name })
})

app.get('/api/profile', async (c) => c.json(await getProfile(c.env.DB, await ensurePlayer(c))))

const PERIODS: LeaderboardPeriod[] = ['day', 'week', 'all']

// Everyone sees the same board, so one database query serves all visitors
// for a short while. Bounds how many rows a burst of traffic can read.
const BOARD_TTL_S = 30

app.get('/api/leaderboard', async (c) => {
  const period = c.req.query('period') as LeaderboardPeriod
  if (!PERIODS.includes(period)) return c.json({ error: 'bad_period' }, 400)

  const cacheKey = new Request(`https://typo.internal/leaderboard/${period}`)
  const cached = await caches.default.match(cacheKey)
  if (cached) return cached

  const entries = await getLeaderboard(c.env.DB, period)
  const res = c.json({ period, entries }, 200, { 'Cache-Control': `public, max-age=${BOARD_TTL_S}` })
  c.executionCtx.waitUntil(caches.default.put(cacheKey, res.clone()))
  return res
})

// The generated Env type does not know which class backs each binding.
export function roomStub(env: Env, roomId: string): DurableObjectStub<RaceRoom> {
  return (env.RACE_ROOM as unknown as DurableObjectNamespace<RaceRoom>).getByName(roomId)
}

export function matchmakerStub(env: Env): DurableObjectStub<Matchmaker> {
  return (env.MATCHMAKER as unknown as DurableObjectNamespace<Matchmaker>).getByName('global')
}

const ROOM_ID = /^([a-z0-9]{6}|pub-[a-z0-9]{12})$/

// Both of these answer 503 when every room slot is in use.
app.post('/api/rooms', async (c) => {
  const me = await ensurePlayer(c)
  await limitCreate(c)
  const roomId = await matchmakerStub(c.env).createPrivate(me.id)
  return roomId ? c.json({ roomId }) : c.json({ error: 'rooms_full' }, 503)
})

app.post('/api/quick-race', async (c) => {
  const player = await ensurePlayer(c)
  await limitCreate(c)
  const roomId = await matchmakerStub(c.env).findRoom(player.id)
  return roomId ? c.json({ roomId }) : c.json({ error: 'rooms_full' }, 503)
})

app.get('/api/rooms/:id', async (c) => {
  const roomId = c.req.param('id')
  if (!ROOM_ID.test(roomId)) return c.json({ error: 'not_found' }, 404)
  const info = await roomStub(c.env, roomId).info()
  return info ? c.json(info) : c.json({ error: 'not_found' }, 404)
})

app.get('/api/rooms/:id/ws', async (c) => {
  const roomId = c.req.param('id')
  if (!ROOM_ID.test(roomId)) return c.json({ error: 'not_found' }, 404)
  if (c.req.header('Upgrade') !== 'websocket') return c.json({ error: 'expected_websocket' }, 426)
  // Browsers always send Origin on WebSocket handshakes. Refusing foreign
  // origins stops other sites from opening a socket with the player's cookie.
  const origin = c.req.header('Origin')
  if (origin && new URL(origin).host !== new URL(c.req.url).host) {
    return c.json({ error: 'bad_origin' }, 403)
  }
  const me = await currentPlayer(c)
  if (!me) return c.json({ error: 'no_session' }, 401)

  // The room trusts these headers, so always overwrite whatever the client sent.
  const headers = new Headers(c.req.raw.headers)
  headers.set('x-player-id', me.id)
  headers.set('x-player-name', encodeURIComponent(me.name))
  return roomStub(c.env, roomId).fetch(new Request(c.req.raw, { headers }))
})

app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404))

export { Matchmaker } from './matchmaker.ts'
export { RaceRoom } from './race-room.ts'

export default app
