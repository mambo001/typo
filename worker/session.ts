import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { Me } from '../shared/protocol.ts'
import { createPlayer, getPlayerBySession } from './db.ts'
import { limitCreate } from './limits.ts'

const COOKIE = 'typo_session'
const MAX_AGE_S = 400 * 24 * 60 * 60

const ADJECTIVES = ['Swift', 'Quiet', 'Bold', 'Lucky', 'Clever', 'Nimble', 'Mellow', 'Brisk', 'Sunny', 'Witty', 'Calm', 'Keen']
const ANIMALS = ['Otter', 'Falcon', 'Lynx', 'Heron', 'Fox', 'Panda', 'Koala', 'Raven', 'Gecko', 'Moose', 'Finch', 'Badger']

function pick<T>(items: T[]): T {
  const n = crypto.getRandomValues(new Uint32Array(1))[0]
  return items[n % items.length]
}

export function randomName(): string {
  const digits = crypto.getRandomValues(new Uint32Array(1))[0] % 90 + 10
  return `${pick(ADJECTIVES)} ${pick(ANIMALS)} ${digits}`
}

function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  return Array.from(view, (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function hashToken(token: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
}

// The player behind this request, or null if the browser has no valid session.
export async function currentPlayer(c: Context<{ Bindings: Env }>): Promise<Me | null> {
  const token = getCookie(c, COOKIE)
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null
  return getPlayerBySession(c.env.DB, await hashToken(token))
}

// Returns the current player, creating a guest (and setting its cookie) if needed.
export async function ensurePlayer(c: Context<{ Bindings: Env }>): Promise<Me> {
  const existing = await currentPlayer(c)
  if (existing) return existing
  await limitCreate(c)

  const token = toHex(crypto.getRandomValues(new Uint8Array(32)))
  const me = await createPlayer(c.env.DB, randomName(), await hashToken(token))
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: new URL(c.req.url).protocol === 'https:',
    path: '/',
    maxAge: MAX_AGE_S,
  })
  return me
}
