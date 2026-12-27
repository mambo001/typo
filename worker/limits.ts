import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'

type Ctx = Context<{ Bindings: Env }>

// Cloudflare sets this header itself, so clients cannot fake it.
function clientKey(c: Ctx): string {
  return c.req.header('CF-Connecting-IP') ?? 'unknown'
}

function tooMany(): HTTPException {
  return new HTTPException(429, {
    res: Response.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '60' } }),
  })
}

// Every API call, including WebSocket handshakes: 120 a minute per IP.
export async function limitApi(c: Ctx): Promise<void> {
  const { success } = await c.env.API_LIMIT.limit({ key: clientKey(c) })
  if (!success) throw tooMany()
}

// Anything that creates something (a guest, a room, a matchmaking seat):
// 20 a minute per IP. These are the calls that write to storage.
export async function limitCreate(c: Ctx): Promise<void> {
  const { success } = await c.env.CREATE_LIMIT.limit({ key: clientKey(c) })
  if (!success) throw tooMany()
}
