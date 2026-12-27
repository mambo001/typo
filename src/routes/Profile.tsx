import { useEffect, useState } from 'react'
import type { Profile as ProfileData } from '../../shared/protocol.ts'
import { Card, Stat } from '../components/ui.tsx'
import { api } from '../lib/api.ts'
import { fmtAgo, fmtPct, fmtPlace, fmtWpm } from '../lib/format.ts'
import { useMe } from '../lib/me.tsx'

export function Profile() {
  const { me } = useMe()
  const [profile, setProfile] = useState<ProfileData | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!me) return
    let cancelled = false
    api.profile().then(
      (p) => !cancelled && setProfile(p),
      () => !cancelled && setFailed(true),
    )
    return () => {
      cancelled = true
    }
  }, [me])

  if (failed) return <p className="pt-16 text-center text-sm text-danger">Could not load your profile.</p>
  if (!profile || !me) return <p className="pt-16 text-center text-sm text-muted">Loading...</p>

  return (
    <div className="animate-rise flex flex-col gap-8 pt-6">
      <div>
        <div className="text-xs uppercase tracking-wider text-muted">Guest racer</div>
        <h1 className="mt-1 text-4xl font-bold tracking-tight">{me.name}</h1>
      </div>

      <div className="flex flex-wrap gap-x-14 gap-y-6">
        <Stat label="best wpm" value={fmtWpm(profile.bestWpm)} accent />
        <Stat label="average wpm" value={fmtWpm(profile.avgWpm)} />
        <Stat label="accuracy" value={profile.races ? fmtPct(profile.avgAccuracy) : '0%'} />
        <Stat label="races" value={profile.races} />
        <Stat label="wins" value={profile.wins} />
      </div>

      <div className="rounded-xl border border-line px-4 py-3 text-sm text-muted">
        You are playing as a guest. Your records are tied to this browser, so clearing its cookies will lose access to
        them. Accounts are coming, and you will be able to keep everything you have earned here.
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Recent races</h2>
        <Card className="overflow-hidden">
          {profile.recent.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted">No finished races yet. Go set a time.</p>
          ) : (
            <ol>
              {profile.recent.map((race) => (
                <li
                  key={race.raceId}
                  className="grid grid-cols-[5rem_1fr_5rem] items-center gap-3 border-b border-line px-4 py-3 sm:grid-cols-[5rem_1fr_5rem_3.5rem_5rem] sm:px-6 text-sm last:border-b-0"
                >
                  <span className="font-mono font-semibold tabular-nums">
                    {fmtWpm(race.wpm)} <span className="text-xs font-normal text-faint">wpm</span>
                  </span>
                  <span className="text-muted">{race.kind === 'public' ? 'Quick race' : 'Private room'}</span>
                  <span className="text-right text-muted">
                    {race.playerCount > 1 ? `${fmtPlace(race.place)} of ${race.playerCount}` : 'solo'}
                  </span>
                  <span className="hidden text-right font-mono tabular-nums text-muted sm:block">{fmtPct(race.accuracy)}</span>
                  <span className="hidden text-right text-xs text-faint sm:block">{fmtAgo(race.finishedAt)}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </section>
    </div>
  )
}
