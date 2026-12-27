import type { PlayerView } from '../../shared/protocol.ts'
import { fmtPct, fmtPlace, fmtWpm } from '../lib/format.ts'
import { Card, Stat } from './ui.tsx'

function headline(me: PlayerView | undefined, total: number): string {
  if (!me?.finished || me.place === null) return 'Out of time'
  if (total === 1) return 'Nice run'
  if (me.place === 1) return 'You won!'
  return `You came ${fmtPlace(me.place)}`
}

export function Results({ players, you }: { players: PlayerView[]; you: string | null }) {
  const me = players.find((p) => p.id === you)
  const ranked = [...players].sort((a, b) => (a.place ?? 99) - (b.place ?? 99) || b.pos - a.pos)

  return (
    <Card className="animate-rise overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-6 border-b border-line px-6 py-6 sm:px-8">
        <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">{headline(me, players.length)}</h2>
        {me?.finished && (
          <div className="flex gap-10">
            <Stat label="wpm" value={fmtWpm(me.wpm)} accent />
            <Stat label="accuracy" value={fmtPct(me.accuracy ?? 0)} />
          </div>
        )}
      </div>
      {/* A solo run has nothing to rank. */}
      <ol className={players.length === 1 ? 'hidden' : ''}>
        {ranked.map((p) => (
          <li
            key={p.id}
            className={`grid grid-cols-[3rem_1fr_5rem_4rem] items-center gap-3 px-6 py-3 text-sm sm:px-8 ${p.id === you ? 'bg-surface-2' : ''}`}
          >
            <span className="font-mono font-semibold text-accent-text">{p.place !== null ? fmtPlace(p.place) : ''}</span>
            <span className="truncate">{p.name}</span>
            {p.finished ? (
              <>
                <span className="text-right font-mono tabular-nums">
                  {fmtWpm(p.wpm)} <span className="text-xs text-faint">wpm</span>
                </span>
                <span className="text-right font-mono tabular-nums text-muted">{fmtPct(p.accuracy ?? 0)}</span>
              </>
            ) : (
              <span className="col-span-2 text-right text-xs text-faint">did not finish</span>
            )}
          </li>
        ))}
      </ol>
    </Card>
  )
}
