import { useEffect, useState } from 'react'
import type { LeaderboardEntry, LeaderboardPeriod } from '../../shared/protocol.ts'
import { Card } from '../components/ui.tsx'
import { api } from '../lib/api.ts'
import { fmtAgo, fmtPct, fmtWpm } from '../lib/format.ts'
import { useMe } from '../lib/me.tsx'

const TABS: { id: LeaderboardPeriod; label: string }[] = [
  { id: 'day', label: 'Today' },
  { id: 'week', label: 'This week' },
  { id: 'all', label: 'All time' },
]

export function Leaderboard() {
  const { me } = useMe()
  const [period, setPeriod] = useState<LeaderboardPeriod>('day')
  // Results remember which period they belong to, so switching tabs shows
  // "Loading" instead of the previous tab's rows.
  const [result, setResult] = useState<{ period: LeaderboardPeriod; entries: LeaderboardEntry[] | null } | null>(null)

  useEffect(() => {
    let cancelled = false
    api.leaderboard(period).then(
      (res) => !cancelled && setResult({ period, entries: res.entries }),
      () => !cancelled && setResult({ period, entries: null }),
    )
    return () => {
      cancelled = true
    }
  }, [period])

  const current = result?.period === period ? result : null
  const failed = current !== null && current.entries === null
  const entries = current?.entries ?? null

  return (
    <div className="animate-rise flex flex-col gap-6 pt-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-bold tracking-tight">Leaderboard</h1>
          <p className="mt-2 text-sm text-muted">Each racer's best quick race. Private rooms do not count.</p>
        </div>
        <div role="tablist" className="flex gap-1 rounded-xl bg-surface-2 p-1">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={period === tab.id}
              onClick={() => setPeriod(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-sm transition ${period === tab.id ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <Card className="overflow-hidden">
        {failed ? (
          <p className="p-8 text-center text-sm text-danger">Could not load the leaderboard.</p>
        ) : entries === null ? (
          <p className="p-8 text-center text-sm text-muted">Loading...</p>
        ) : entries.length === 0 ? (
          <p className="p-8 text-center text-sm text-muted">No races yet in this period. Be the first on the board.</p>
        ) : (
          <ol>
            {entries.map((entry, i) => (
              <li
                key={entry.playerId}
                className={`grid grid-cols-[2rem_1fr_5rem] items-center gap-3 border-b border-line px-4 py-3 sm:grid-cols-[2.5rem_1fr_5rem_3.5rem_5rem] sm:px-6 text-sm last:border-b-0 ${entry.playerId === me?.id ? 'bg-surface-2' : ''}`}
              >
                <span className={`font-mono tabular-nums ${i < 3 ? 'font-bold text-accent-text' : 'text-faint'}`}>{i + 1}</span>
                <span className="truncate">
                  {entry.name}
                  {entry.playerId === me?.id && <span className="ml-2 text-xs text-faint">you</span>}
                </span>
                <span className="text-right font-mono font-semibold tabular-nums">
                  {fmtWpm(entry.wpm)} <span className="text-xs font-normal text-faint">wpm</span>
                </span>
                <span className="hidden text-right font-mono tabular-nums text-muted sm:block">{fmtPct(entry.accuracy)}</span>
                <span className="hidden text-right text-xs text-faint sm:block">{fmtAgo(entry.finishedAt)}</span>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  )
}
