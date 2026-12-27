import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import {
  CLOSE_IDLE,
  CLOSE_REPLACED,
  CLOSE_ROOM_FULL,
  type ClientMessage,
  type RoomSnapshot,
} from '../../shared/protocol.ts'
import { accuracy, wpm } from '../../shared/scoring.ts'
import { PassageView } from '../components/PassageView.tsx'
import { RaceTrack } from '../components/RaceTrack.tsx'
import { Results } from '../components/Results.tsx'
import { Button, Card, Kbd, Notice, Stat } from '../components/ui.tsx'
import { api, ApiError, explain } from '../lib/api.ts'
import { fmtClock, fmtPct, fmtWpm } from '../lib/format.ts'
import { useMe } from '../lib/me.tsx'
import { applyInput, typingPos, type TypingState } from '../lib/typing.ts'
import { useNow } from '../lib/useNow.ts'
import { useRoomSocket } from '../lib/useRoomSocket.ts'

const PROGRESS_INTERVAL_MS = 250

// Runs `action` when Enter is pressed outside of a text field or button.
function useEnter(action: (() => void) | null) {
  useEffect(() => {
    if (!action) return
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (e.key !== 'Enter' || e.repeat || tag === 'BUTTON' || tag === 'A') return
      e.preventDefault()
      action()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [action])
}

function useQuickRace() {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const go = useCallback(async () => {
    setBusy(true)
    setFailure(null)
    try {
      const { roomId } = await api.quickRace()
      navigate(`/r/${roomId}`, { replace: true })
    } catch (err) {
      setFailure(explain(err))
    } finally {
      setBusy(false)
    }
  }, [navigate])
  return { go, busy, failure }
}

function InviteLink({ roomId }: { roomId: string }) {
  const [copied, setCopied] = useState(false)
  const url = `${location.origin}/r/${roomId}`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard blocked: the link is still visible to copy by hand.
    }
  }
  return (
    <div className="flex items-center gap-2 rounded-xl border border-line bg-bg py-1.5 pl-4 pr-1.5">
      <span className="min-w-0 flex-1 truncate font-mono text-sm text-muted">{url}</span>
      <Button onClick={copy} className="shrink-0 py-2">
        {copied ? 'Copied' : 'Copy link'}
      </Button>
    </div>
  )
}

function Lobby({ state, you, send }: { state: RoomSnapshot; you: string | null; send: (m: ClientMessage) => void }) {
  const now = useNow(250, state.kind === 'public')
  const isHost = state.hostId === you
  const canStart = state.kind === 'private' && isHost
  const start = useCallback(() => send({ t: 'start' }), [send])
  useEnter(canStart ? start : null)

  return (
    <Card className="animate-rise flex flex-col gap-6 p-6 sm:p-8">
      {state.kind === 'private' ? (
        <div className="flex flex-col gap-4">
          <div>
            <div className="text-xs uppercase tracking-wider text-muted">Private room</div>
            <h1 className="mt-1 font-mono text-4xl font-bold tracking-[0.2em]">{state.roomId}</h1>
          </div>
          <InviteLink roomId={state.roomId} />
        </div>
      ) : (
        <div>
          <div className="text-xs uppercase tracking-wider text-muted">Quick race</div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight">Looking for racers</h1>
          <p className="mt-2 text-sm text-muted">
            {state.lobbyEndsAt
              ? `Starting in ${Math.max(0, Math.ceil((state.lobbyEndsAt - now) / 1000))}s, with whoever is here.`
              : 'Starting shortly.'}
          </p>
        </div>
      )}

      <RaceTrack players={state.players} you={you} hostId={state.hostId} passageLength={0} showHost hideSpeed />

      {state.kind === 'private' && (
        <div className="flex items-center gap-4">
          {canStart ? (
            <>
              <Button variant="primary" onClick={start} className="px-6">
                {state.players.length > 1 ? 'Start race' : 'Start solo'}
              </Button>
              <span className="hidden text-xs text-muted sm:inline">
                or press <Kbd>Enter</Kbd>
              </span>
            </>
          ) : (
            <p className="text-sm text-muted">Waiting for the host to start the race.</p>
          )}
        </div>
      )}
    </Card>
  )
}

interface BoardProps {
  state: RoomSnapshot
  you: string | null
  clockOffset: number
  send: (m: ClientMessage) => void
}

// The race itself: countdown, typing, and results. Mounted fresh for each
// race (keyed by start time), so typing state never leaks between rounds.
function RaceBoard({ state, you, clockOffset, send }: BoardProps) {
  const passage = state.passage!
  const text = passage.text
  const startsAt = state.startsAt!
  const me = state.players.find((p) => p.id === you)
  const meFinished = me?.finished ?? false

  // Resume from the server's position after a page reload mid-race.
  const [typing, input] = useReducer(
    (current: TypingState, value: string) => applyInput(current, text, value),
    { typed: text.slice(0, me?.pos ?? 0), errors: 0 },
  )
  const pos = typingPos(typing, text)
  const done = pos === text.length

  const ticking = state.phase === 'countdown' || state.phase === 'racing'
  const now = useNow(100, ticking) + clockOffset
  const started = now >= startsAt
  const active = ticking && started && !meFinished && !done && me !== undefined
  const elapsed = Math.max(0, Math.min(now, state.endsAt!) - startsAt)
  const countdown = Math.ceil((startsAt - now) / 1000)

  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (active) inputRef.current?.focus()
  }, [active])
  useEffect(() => {
    if (!active) return
    const refocus = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key === 'Tab') return
      if (document.activeElement !== inputRef.current) inputRef.current?.focus()
    }
    window.addEventListener('keydown', refocus)
    return () => window.removeEventListener('keydown', refocus)
  }, [active])

  // Report progress a few times a second. Positions are absolute, so a lost
  // or refused message is corrected by the next one.
  const latest = useRef({ pos, errors: typing.errors, sent: -1 })
  useEffect(() => {
    latest.current.pos = pos
    latest.current.errors = typing.errors
  })
  const reporting = state.phase === 'racing' && !meFinished && me !== undefined
  useEffect(() => {
    if (!reporting) return
    const report = () => {
      const l = latest.current
      const finishedLocally = l.pos === text.length
      if (l.pos === l.sent && !finishedLocally) return
      l.sent = l.pos
      send({ t: 'progress', pos: l.pos, errors: l.errors })
    }
    report()
    const id = setInterval(report, PROGRESS_INTERVAL_MS)
    return () => clearInterval(id)
  }, [reporting, send, text.length])
  // Send the finish right away instead of waiting for the next interval.
  useEffect(() => {
    if (done && reporting) send({ t: 'progress', pos: text.length, errors: latest.current.errors })
  }, [done, reporting, send, text.length])

  const liveWpm = me?.finished ? me.wpm : wpm(pos, elapsed)
  const liveAccuracy = me?.finished ? (me.accuracy ?? 1) : pos > 0 ? accuracy(pos, typing.errors) : 1
  const remaining = state.endsAt! - now

  return (
    <div className="flex flex-col gap-6">
      {state.phase === 'finished' && <Results players={state.players} you={you} />}

      {state.phase !== 'finished' && (
        <Card className="p-6 sm:px-8">
          <RaceTrack
            players={state.players}
            you={you}
            hostId={state.hostId}
            passageLength={text.length}
            local={{ pos, wpm: liveWpm }}
          />
        </Card>
      )}

      <div className="relative">
        <PassageView
          text={text}
          typed={typing.typed}
          pos={pos}
          active={active}
          dimmed={state.phase === 'finished'}
          inputRef={inputRef}
          onInput={input}
        />
        {ticking && !started && countdown > 0 && (
          <div className="pointer-events-none absolute -top-5 right-6 flex items-center gap-3 rounded-full border border-line bg-bg py-1.5 pl-5 pr-2 shadow-lg">
            <span className="text-sm text-muted">Get ready</span>
            <span
              key={countdown}
              className="animate-pop flex size-10 items-center justify-center rounded-full bg-accent font-mono text-xl font-bold text-accent-ink"
            >
              {countdown}
            </span>
          </div>
        )}
      </div>

      {state.phase !== 'finished' && (
        <div className="flex flex-wrap items-end gap-x-12 gap-y-4 px-1">
          <Stat label="wpm" value={fmtWpm(liveWpm)} accent />
          <Stat label="accuracy" value={fmtPct(liveAccuracy)} />
          <Stat label="time" value={fmtClock(elapsed)} />
          <div className="ml-auto text-right text-sm text-muted">
            {meFinished || done ? (
              'Finished! Waiting for the others.'
            ) : started && remaining < 30_000 ? (
              <span className="text-danger">{Math.max(0, Math.ceil(remaining / 1000))}s left</span>
            ) : !me ? (
              'Watching this race'
            ) : null}
          </div>
        </div>
      )}
    </div>
  )
}

function FinishedActions({ state, you, send }: { state: RoomSnapshot; you: string | null; send: (m: ClientMessage) => void }) {
  const quick = useQuickRace()
  const isHost = state.hostId === you
  const rematch = useCallback(() => send({ t: 'rematch' }), [send])
  const primary = state.kind === 'public' ? quick.go : isHost ? rematch : null
  useEnter(primary)

  return (
    <div className="flex flex-wrap items-center gap-3">
      {state.kind === 'public' ? (
        <Button variant="primary" onClick={quick.go} disabled={quick.busy} className="px-6">
          Race again
        </Button>
      ) : isHost ? (
        <Button variant="primary" onClick={rematch} className="px-6">
          Rematch
        </Button>
      ) : (
        <p className="text-sm text-muted">Waiting for the host to start a rematch.</p>
      )}
      {primary && (
        <span className="hidden text-xs text-muted sm:inline">
          or press <Kbd>Enter</Kbd>
        </span>
      )}
      <Link to="/" className="ml-auto rounded-xl px-4 py-2.5 text-sm text-muted transition hover:bg-surface-2 hover:text-ink">
        Leave room
      </Link>
      {quick.failure && (
        <p role="alert" className="w-full text-sm text-danger">
          {quick.failure}
        </p>
      )}
    </div>
  )
}

function ConnectedRoom({ roomId }: { roomId: string }) {
  const { me } = useMe()
  const conn = useRoomSocket(roomId, me !== null)
  const quick = useQuickRace()
  const isPublic = roomId.startsWith('pub-')

  // A public room that filled or started while we were on the way: try another.
  const requeue =
    conn.status === 'refused' && conn.closeCode !== CLOSE_REPLACED && conn.closeCode !== CLOSE_IDLE && isPublic
  const { go: requeueGo } = quick
  useEffect(() => {
    if (requeue) void requeueGo()
  }, [requeue, requeueGo])

  if (requeue && quick.failure) {
    return (
      <Notice title="No race available">
        <p className="text-muted">{quick.failure}</p>
        <Link to="/" className="rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink">
          Back home
        </Link>
      </Notice>
    )
  }

  if (conn.status === 'refused' && conn.closeCode === CLOSE_IDLE) {
    return (
      <Notice title="Room closed">
        <p className="text-muted">This room sat idle for a while, so it was closed to make space for others.</p>
        <Link to="/" className="rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink">
          Start a new race
        </Link>
      </Notice>
    )
  }

  if (conn.status === 'refused' && !requeue) {
    if (conn.closeCode === CLOSE_REPLACED) {
      return (
        <Notice title="Opened in another tab">
          <p className="text-muted">This room is active in another tab or window of this browser.</p>
          <Button variant="primary" onClick={() => location.reload()}>
            Use this tab instead
          </Button>
        </Notice>
      )
    }
    return (
      <Notice title={conn.closeCode === CLOSE_ROOM_FULL ? 'This room is full' : 'This race already started'}>
        <p className="text-muted">
          {conn.closeCode === CLOSE_ROOM_FULL
            ? 'Rooms hold up to five racers.'
            : 'You can join once this round is over, or start your own.'}
        </p>
        <div className="flex gap-3">
          <Button onClick={() => location.reload()}>Try again</Button>
          <Link to="/" className="rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink">
            Back home
          </Link>
        </div>
      </Notice>
    )
  }

  if (conn.status === 'lost') {
    return (
      <Notice title="Connection lost">
        <p className="text-muted">We could not reach the race server.</p>
        <Button variant="primary" onClick={() => location.reload()}>
          Reconnect
        </Button>
      </Notice>
    )
  }

  const { state } = conn
  if (!state) return <Notice title={requeue ? 'Finding another race' : 'Joining room'} />

  return (
    <div className="flex flex-col gap-6">
      {conn.status === 'reconnecting' && (
        <div className="rounded-xl bg-danger-bg px-4 py-2 text-center text-sm text-danger">Reconnecting...</div>
      )}
      {state.phase === 'lobby' ? (
        <Lobby state={state} you={conn.you} send={conn.send} />
      ) : (
        <RaceBoard key={state.startsAt} state={state} you={conn.you} clockOffset={conn.clockOffset} send={conn.send} />
      )}
      {state.phase === 'finished' && <FinishedActions state={state} you={conn.you} send={conn.send} />}
    </div>
  )
}

export function Room() {
  const roomId = (useParams().roomId ?? '').toLowerCase()
  return <RoomGate key={roomId} roomId={roomId} />
}

// Checks the room exists before opening a socket, so a bad link gets a clear
// message instead of endless reconnect attempts.
function RoomGate({ roomId }: { roomId: string }) {
  const [exists, setExists] = useState<boolean | null>(null)

  useEffect(() => {
    let cancelled = false
    api.roomInfo(roomId).then(
      () => !cancelled && setExists(true),
      // Only a definite 404 means the room is gone; otherwise let the socket try.
      (err) => !cancelled && setExists(!(err instanceof ApiError && err.status === 404)),
    )
    return () => {
      cancelled = true
    }
  }, [roomId])

  if (exists === null) return <Notice title="Joining room" />
  if (!exists) {
    return (
      <Notice title="Room not found">
        <p className="text-muted">
          There is no room with the code <span className="font-mono text-ink">{roomId}</span>. It may have expired.
        </p>
        <Link to="/" className="rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink">
          Back home
        </Link>
      </Notice>
    )
  }
  return <ConnectedRoom roomId={roomId} />
}
