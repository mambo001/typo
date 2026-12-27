import type { PlayerView } from '../../shared/protocol.ts'
import { fmtPlace, fmtWpm, LANE_COLORS } from '../lib/format.ts'

interface Props {
  players: PlayerView[]
  you: string | null
  hostId: string | null
  passageLength: number
  // The local player's own numbers, which are fresher than the server echo.
  local?: { pos: number; wpm: number }
  showHost?: boolean
  // Lobbies have no speeds to show yet.
  hideSpeed?: boolean
}

// One lane per racer, with a marker that moves as they type.
export function RaceTrack({ players, you, hostId, passageLength, local, showHost = false, hideSpeed = false }: Props) {
  return (
    <ol className="flex flex-col gap-3">
      {players.map((p, i) => {
        const isYou = p.id === you
        const pos = isYou && local && !p.finished ? local.pos : p.pos
        const wpm = isYou && local && !p.finished ? local.wpm : p.wpm
        const progress = passageLength > 0 ? Math.min(1, pos / passageLength) : 0
        const color = LANE_COLORS[i % LANE_COLORS.length]
        return (
          <li
            key={p.id}
            className={`grid grid-cols-[minmax(0,6.5rem)_1fr_4rem] items-center gap-3 sm:grid-cols-[minmax(0,9rem)_1fr_4.5rem] sm:gap-4 transition-opacity ${p.connected ? '' : 'opacity-40'}`}
          >
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} />
              <span className={`truncate ${isYou ? 'font-semibold text-ink' : 'text-muted'}`}>{p.name}</span>
              {isYou && <span className="hidden shrink-0 text-xs text-faint sm:inline">you</span>}
              {showHost && p.id === hostId && !isYou && <span className="shrink-0 text-xs text-faint">host</span>}
            </div>

            <div className="relative h-2 rounded-full bg-surface-2">
              <div
                className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-300 ease-linear"
                style={{ width: `${progress * 100}%`, background: color, opacity: 0.35 }}
              />
              <div
                className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bg transition-[left] duration-300 ease-linear"
                style={{ left: `${progress * 100}%`, background: color }}
              />
            </div>

            <div className="text-right font-mono text-sm tabular-nums">
              {p.finished && p.place !== null ? (
                <span className="animate-pop inline-block font-semibold text-accent-text">{fmtPlace(p.place)}</span>
              ) : !p.connected ? (
                <span className="text-xs text-faint">offline</span>
              ) : hideSpeed ? (
                <span className="text-xs text-faint">ready</span>
              ) : (
                <span className="text-muted">
                  {fmtWpm(wpm)} <span className="text-xs text-faint">wpm</span>
                </span>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
