import { Hono } from 'hono'
import type { LeaderboardPeriod } from '../shared/protocol.ts'
import { cleanName } from '../shared/scoring.ts'
import { getLeaderboard, getProfile, renamePlayer } from './db.ts'
import { currentPlayer, ensurePlayer } from './session.ts'

const app = new Hono<{ Bindings: Env }>()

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

app.get('/api/leaderboard', async (c) => {
  const period = c.req.query('period') as LeaderboardPeriod
  if (!PERIODS.includes(period)) return c.json({ error: 'bad_period' }, 400)
  const entries = await getLeaderboard(c.env.DB, period)
  return c.json({ period, entries }, 200, { 'Cache-Control': 'public, max-age=30' })
})

app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404))

export default app
