import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import type { Profile } from '../../shared/protocol.ts'
import { Button, Card, Kbd, Stat } from '../components/ui.tsx'
import { api, explain } from '../lib/api.ts'
import { fmtPct, fmtWpm } from '../lib/format.ts'
import { useMe } from '../lib/me.tsx'

export function Home() {
  const navigate = useNavigate()
  const { me } = useMe()
  const [busy, setBusy] = useState<'quick' | 'private' | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [profile, setProfile] = useState<Profile | null>(null)

  useEffect(() => {
    if (!me) return
    let cancelled = false
    api.profile().then(
      (p) => !cancelled && setProfile(p),
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [me])

  const enter = async (kind: 'quick' | 'private') => {
    if (busy) return
    setBusy(kind)
    setFailure(null)
    try {
      const { roomId } = kind === 'quick' ? await api.quickRace() : await api.createRoom()
      navigate(`/r/${roomId}`)
    } catch (err) {
      setFailure(explain(err))
      setBusy(null)
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'BUTTON' || tag === 'A' || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      if (e.key === 'Enter') void enter('quick')
      if (e.key === 'p' || e.key === 'P') void enter('private')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const joinByCode = (event: FormEvent) => {
    event.preventDefault()
    const clean = code.trim().toLowerCase().split('/').pop() ?? ''
    if (clean) navigate(`/r/${clean}`)
  }

  return (
    <div className="animate-rise flex flex-col gap-10 pt-6 sm:pt-14">
      <div>
        <h1 className="max-w-2xl text-5xl font-extrabold leading-[1.02] tracking-tight sm:text-7xl">
          Type fast.
          <br />
          <span className="text-accent-text">Race anyone.</span>
        </h1>
        <p className="mt-5 max-w-md text-lg text-muted">
          Live typing races with friends or strangers. No sign-up: jump in and your records follow this browser.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="flex flex-col gap-5 p-6">
          <div>
            <h2 className="text-xl font-semibold">Quick race</h2>
            <p className="mt-1 text-sm text-muted">Get matched with whoever is online. Counts for the leaderboard.</p>
          </div>
          <div className="mt-auto flex items-center gap-3">
            <Button variant="primary" onClick={() => enter('quick')} disabled={busy !== null} className="px-6">
              {busy === 'quick' ? 'Finding a race...' : 'Race now'}
            </Button>
            <span className="hidden sm:inline">
              <Kbd>Enter</Kbd>
            </span>
          </div>
        </Card>

        <Card className="flex flex-col gap-5 p-6">
          <div>
            <h2 className="text-xl font-semibold">Private room</h2>
            <p className="mt-1 text-sm text-muted">Share a link with friends, or warm up on your own.</p>
          </div>
          <div className="mt-auto flex flex-wrap items-center gap-3">
            <Button onClick={() => enter('private')} disabled={busy !== null} className="px-6">
              {busy === 'private' ? 'Creating...' : 'Create room'}
            </Button>
            <span className="hidden sm:inline">
              <Kbd>P</Kbd>
            </span>
            <form onSubmit={joinByCode} className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="room code"
                aria-label="Room code"
                maxLength={80}
                className="min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 py-2.5 font-mono text-sm sm:w-32 sm:flex-none outline-none placeholder:text-faint focus:border-accent-text"
              />
              <Button type="submit" variant="ghost" disabled={!code.trim()}>
                Join
              </Button>
            </form>
          </div>
        </Card>
      </div>

      {failure && (
        <p role="alert" className="text-sm text-danger">
          {failure}
        </p>
      )}

      {profile && profile.races > 0 && (
        <div className="flex flex-wrap gap-x-14 gap-y-6 border-t border-line pt-8">
          <Stat label="best wpm" value={fmtWpm(profile.bestWpm)} accent />
          <Stat label="average wpm" value={fmtWpm(profile.avgWpm)} />
          <Stat label="accuracy" value={fmtPct(profile.avgAccuracy)} />
          <Stat label="races" value={profile.races} />
        </div>
      )}
    </div>
  )
}
