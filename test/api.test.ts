import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import type { LeaderboardEntry, Me, Profile } from '../shared/protocol.ts'
import { saveRace } from '../worker/db.ts'
import { call, newGuest } from './helpers.ts'


describe('guest identity', () => {
  it('creates a guest once and recognises the cookie afterwards', async () => {
    const { me, cookie } = await newGuest()
    expect(me.name.length).toBeGreaterThan(3)

    const again = await call(`/api/me`, { headers: { cookie } })
    expect(again.headers.get('set-cookie')).toBeNull()
    expect(await again.json<Me>()).toEqual(me)
  })

  it('sets an HttpOnly cookie and stores only a hash of it', async () => {
    const res = await call(`/api/me`)
    const header = res.headers.get('set-cookie')!
    expect(header).toContain('HttpOnly')
    const token = header.split(';')[0].split('=')[1]
    const row = await env.DB.prepare('SELECT 1 AS hit FROM sessions WHERE token_hash = ?').bind(token).first()
    expect(row).toBeNull()
  })

  it('ignores a forged cookie and issues a fresh guest', async () => {
    const res = await call(`/api/me`, {
      headers: { cookie: `typo_session=${'a'.repeat(64)}` },
    })
    expect(res.headers.get('set-cookie')).not.toBeNull()
  })

  it('renames a player and rejects bad names', async () => {
    const { me, cookie } = await newGuest()
    const patch = (name: unknown, headers: Record<string, string> = { cookie }) =>
      call(`/api/me`, {
        method: 'PATCH',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      })

    const ok = await patch('  Typing   Tiger ')
    expect(await ok.json()).toEqual({ id: me.id, name: 'Typing Tiger' })
    expect((await patch('<b>')).status).toBe(400)
    expect((await patch('Nobody', {})).status).toBe(401)
  })
})

describe('records', () => {
  it('builds a profile and leaderboard from saved races', async () => {
    const a = await newGuest()
    const b = await newGuest()
    const now = Date.now()
    const race = (id: string, kind: 'public' | 'private', wpmA: number, wpmB: number, finishedAt: number) =>
      saveRace(env.DB, {
        raceId: id,
        roomId: 'room',
        kind,
        passageId: 'p1',
        startedAt: finishedAt - 60_000,
        results: [
          { playerId: a.me.id, wpm: wpmA, accuracy: 0.95, place: wpmA > wpmB ? 1 : 2, durationMs: 50_000, finishedAt },
          { playerId: b.me.id, wpm: wpmB, accuracy: 0.9, place: wpmA > wpmB ? 2 : 1, durationMs: 55_000, finishedAt },
        ],
      })

    await race(`${a.me.id}-1`, 'public', 80, 70, now - 1000)
    await race(`${a.me.id}-2`, 'public', 60, 90, now - 3 * 24 * 60 * 60 * 1000)
    await race(`${a.me.id}-3`, 'private', 120, 50, now - 500)
    // Saving the same race twice must not duplicate results.
    await race(`${a.me.id}-1`, 'public', 80, 70, now - 1000)

    const profile = await (
      await call(`/api/profile`, { headers: { cookie: a.cookie } })
    ).json<Profile>()
    expect(profile.races).toBe(3)
    expect(profile.bestWpm).toBe(120)
    expect(profile.wins).toBe(2)
    expect(profile.recent.map((r) => r.wpm)).toEqual([120, 80, 60])

    const board = async (period: string) => {
      const res = await call(`/api/leaderboard?period=${period}`)
      const { entries } = await res.json<{ entries: LeaderboardEntry[] }>()
      return entries.filter((e) => e.playerId === a.me.id || e.playerId === b.me.id)
    }
    // Private races never count; the day board excludes the 3 day old race.
    expect((await board('day')).map((e) => [e.playerId, e.wpm])).toEqual([
      [a.me.id, 80],
      [b.me.id, 70],
    ])
    expect((await board('week')).map((e) => [e.playerId, e.wpm])).toEqual([
      [b.me.id, 90],
      [a.me.id, 80],
    ])
    expect((await call(`/api/leaderboard?period=nope`)).status).toBe(400)
  })
})
