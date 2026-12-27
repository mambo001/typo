import type {
  LeaderboardEntry,
  LeaderboardPeriod,
  Me,
  Profile,
  RaceHistoryEntry,
  RoomKind,
} from '../shared/protocol.ts'

export async function createPlayer(db: D1Database, name: string, tokenHash: string): Promise<Me> {
  const id = crypto.randomUUID()
  const now = Date.now()
  await db.batch([
    db.prepare('INSERT INTO players (id, name, created_at) VALUES (?, ?, ?)').bind(id, name, now),
    db
      .prepare('INSERT INTO sessions (token_hash, player_id, created_at) VALUES (?, ?, ?)')
      .bind(tokenHash, id, now),
  ])
  return { id, name }
}

export async function getPlayerBySession(db: D1Database, tokenHash: string): Promise<Me | null> {
  return db
    .prepare(
      'SELECT p.id, p.name FROM sessions s JOIN players p ON p.id = s.player_id WHERE s.token_hash = ?',
    )
    .bind(tokenHash)
    .first<Me>()
}

export async function renamePlayer(db: D1Database, playerId: string, name: string): Promise<void> {
  await db.prepare('UPDATE players SET name = ? WHERE id = ?').bind(name, playerId).run()
}

export interface RaceRecord {
  raceId: string
  roomId: string
  kind: RoomKind
  passageId: string
  startedAt: number
  results: {
    playerId: string
    wpm: number
    accuracy: number
    place: number
    durationMs: number
    finishedAt: number
  }[]
}

// Safe to call more than once for the same race.
export async function saveRace(db: D1Database, race: RaceRecord): Promise<void> {
  if (race.results.length === 0) return
  const count = race.results.length
  await db.batch([
    db
      .prepare(
        'INSERT OR IGNORE INTO races (id, room_id, kind, passage_id, started_at, player_count) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .bind(race.raceId, race.roomId, race.kind, race.passageId, race.startedAt, count),
    ...race.results.map((r) =>
      db
        .prepare(
          'INSERT OR IGNORE INTO race_results (race_id, player_id, kind, player_count, wpm, accuracy, place, duration_ms, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(race.raceId, r.playerId, race.kind, count, r.wpm, r.accuracy, r.place, r.durationMs, r.finishedAt),
    ),
  ])
}

export async function getProfile(db: D1Database, me: Me): Promise<Profile> {
  const [stats, recent] = await db.batch([
    db
      .prepare(
        `SELECT COUNT(*) AS races, COALESCE(MAX(wpm), 0) AS bestWpm, COALESCE(AVG(wpm), 0) AS avgWpm,
                COALESCE(AVG(accuracy), 0) AS avgAccuracy,
                COALESCE(SUM(place = 1 AND player_count > 1), 0) AS wins
         FROM race_results WHERE player_id = ?`,
      )
      .bind(me.id),
    db
      .prepare(
        `SELECT race_id AS raceId, kind, wpm, accuracy, place, player_count AS playerCount, finished_at AS finishedAt
         FROM race_results WHERE player_id = ? ORDER BY finished_at DESC LIMIT 20`,
      )
      .bind(me.id),
  ])
  const s = stats.results[0] as Omit<Profile, 'me' | 'recent'>
  return { me, ...s, recent: recent.results as RaceHistoryEntry[] }
}

const PERIOD_MS: Record<LeaderboardPeriod, number | null> = {
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  all: null,
}

// Each player's best public race in the period, fastest first.
export async function getLeaderboard(
  db: D1Database,
  period: LeaderboardPeriod,
  now = Date.now(),
): Promise<LeaderboardEntry[]> {
  const span = PERIOD_MS[period]
  const since = span === null ? 0 : now - span
  const { results } = await db
    .prepare(
      `SELECT r.player_id AS playerId, p.name, MAX(r.wpm) AS wpm, r.accuracy, r.finished_at AS finishedAt
       FROM race_results r JOIN players p ON p.id = r.player_id
       WHERE r.kind = 'public' AND r.finished_at >= ?
       GROUP BY r.player_id ORDER BY wpm DESC LIMIT 50`,
    )
    .bind(since)
    .all<LeaderboardEntry>()
  return results
}
