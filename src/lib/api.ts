import type { LeaderboardEntry, LeaderboardPeriod, Me, Profile, RoomInfo } from '../../shared/protocol.ts'

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string) {
    super(`${status} ${code}`)
    this.status = status
    this.code = code
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new ApiError(res.status, body?.error ?? 'request_failed')
  }
  return res.json() as Promise<T>
}

function send(method: string, body?: unknown): RequestInit {
  if (body === undefined) return { method }
  return { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
}

export const api = {
  me: () => request<Me>('/api/me'),
  rename: (name: string) => request<Me>('/api/me', send('PATCH', { name })),
  profile: () => request<Profile>('/api/profile'),
  leaderboard: (period: LeaderboardPeriod) =>
    request<{ period: LeaderboardPeriod; entries: LeaderboardEntry[] }>(`/api/leaderboard?period=${period}`),
  createRoom: () => request<{ roomId: string }>('/api/rooms', send('POST')),
  quickRace: () => request<{ roomId: string }>('/api/quick-race', send('POST')),
  roomInfo: (roomId: string) => request<RoomInfo>(`/api/rooms/${roomId}`),
}
