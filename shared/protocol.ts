// Wire protocol and constants shared by the Worker and the React app.

export const MAX_PLAYERS = 5
export const COUNTDOWN_MS = 4000
// How long a public room waits for more players after the first one joins.
export const PUBLIC_WAIT_MS = 8000
export const RACE_MAX_MS = 150_000
// Abuse limits. Small on purpose while the game is new.
export const MAX_ACTIVE_ROOMS = 3
// A lobby or results screen that sits untouched this long is shut down.
export const ROOM_IDLE_MS = 10 * 60_000
// How long a room with nobody connected keeps its slot.
export const EMPTY_ROOM_GRACE_MS = 60_000
// The same for a quick race that has already started. Long enough to reload or
// reconnect, but shorter than PUBLIC_WAIT_MS, so a player going from race to
// race frees each room before the one after next starts filling.
export const STARTED_ROOM_GRACE_MS = 7_000
export const NAME_MIN = 2
export const NAME_MAX = 20

export type RoomKind = 'private' | 'public'
export type Phase = 'lobby' | 'countdown' | 'racing' | 'finished'

export interface Passage {
  id: string
  text: string
  source: string
}

export interface PlayerView {
  id: string
  name: string
  connected: boolean
  pos: number
  wpm: number
  finished: boolean
  place: number | null
  accuracy: number | null
}

export interface RoomSnapshot {
  roomId: string
  kind: RoomKind
  phase: Phase
  hostId: string | null
  players: PlayerView[]
  // Null in the lobby so nobody can practice the text before the countdown.
  passage: Passage | null
  // Epoch ms on the server clock.
  startsAt: number | null
  endsAt: number | null
  // Public lobbies only: when the countdown will begin.
  lobbyEndsAt: number | null
  serverNow: number
}

export interface RoomInfo {
  roomId: string
  kind: RoomKind
  phase: Phase
  playerCount: number
}

export type ClientMessage =
  | { t: 'start' }
  | { t: 'progress'; pos: number; errors: number }
  | { t: 'rematch' }

export interface ProgressEntry {
  id: string
  pos: number
  wpm: number
}

export type ServerMessage =
  | { t: 'state'; you: string; state: RoomSnapshot }
  | { t: 'progress'; players: ProgressEntry[] }
  | { t: 'error'; code: ErrorCode }
  // Sent just before the server closes a socket it will not admit. Carries the
  // same code as the close frame, for clients that never see that frame.
  | { t: 'refused'; code: number }

export type ErrorCode = 'not_host' | 'bad_message' | 'not_allowed'

// WebSocket close codes the client reacts to.
export const CLOSE_ROOM_FULL = 4001
export const CLOSE_ROOM_LOCKED = 4002
export const CLOSE_REPLACED = 4003
export const CLOSE_IDLE = 4004

export interface Me {
  id: string
  name: string
}

export interface RaceHistoryEntry {
  raceId: string
  kind: RoomKind
  wpm: number
  accuracy: number
  place: number
  playerCount: number
  finishedAt: number
}

export interface Profile {
  me: Me
  races: number
  bestWpm: number
  avgWpm: number
  avgAccuracy: number
  wins: number
  recent: RaceHistoryEntry[]
}

export type LeaderboardPeriod = 'day' | 'week' | 'all'

export interface LeaderboardEntry {
  playerId: string
  name: string
  wpm: number
  accuracy: number
  finishedAt: number
}
