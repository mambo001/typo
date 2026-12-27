import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'

interface Props {
  text: string
  typed: string
  // Number of leading characters typed correctly.
  pos: number
  // Whether the player can type right now.
  active: boolean
  dimmed?: boolean
  inputRef: RefObject<HTMLInputElement | null>
  onInput: (value: string) => void
}

const BLOCKED_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])

// The passage with per-character feedback and a caret that glides between
// letters. A transparent input on top captures typing, which keeps mobile
// keyboards and input methods working.
export function PassageView({ text, typed, pos, active, dimmed = false, inputRef, onInput }: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const charRefs = useRef<(HTMLSpanElement | null)[]>([])
  const [caret, setCaret] = useState<{ x: number; y: number; h: number } | null>(null)
  const [focused, setFocused] = useState(false)
  const [width, setWidth] = useState(0)

  // Split into words (each keeping its trailing space) so lines wrap cleanly.
  const words = useMemo(() => {
    const out: { start: number; chars: string[] }[] = []
    let start = 0
    for (const word of text.split(/(?<= )/)) {
      out.push({ start, chars: [...word] })
      start += word.length
    }
    return out
  }, [text])

  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    const observer = new ResizeObserver(() => setWidth(box.clientWidth))
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  const caretIndex = typed.length
  useLayoutEffect(() => {
    const atEnd = caretIndex >= text.length
    const span = charRefs.current[atEnd ? text.length - 1 : caretIndex]
    if (!span) return
    setCaret({
      x: span.offsetLeft + (atEnd ? span.offsetWidth : 0),
      y: span.offsetTop,
      h: span.offsetHeight,
    })
  }, [caretIndex, text, width])

  return (
    <div
      ref={boxRef}
      className={`relative rounded-2xl border border-line bg-surface px-6 py-7 font-mono text-xl leading-[1.9] transition-opacity sm:px-9 sm:text-2xl sm:leading-[1.9] ${dimmed ? 'opacity-60' : ''}`}
    >
      <div aria-hidden="true" className="relative select-none">
        {caret && active && (
          <span
            className={`absolute w-[3px] rounded-full bg-accent-text transition-transform duration-100 ease-out ${focused ? 'animate-caret' : 'opacity-30'}`}
            style={{ height: caret.h * 0.72, top: caret.h * 0.14, left: -1, transform: `translate(${caret.x}px, ${caret.y}px)` }}
          />
        )}
        {words.map((word) => (
          <span key={word.start} className="inline-block whitespace-pre">
            {word.chars.map((char, offset) => {
              const i = word.start + offset
              const wrong = i >= pos && i < typed.length
              const cls = i < pos ? 'text-ink' : wrong ? 'rounded-[3px] bg-danger-bg text-danger' : 'text-muted'
              return (
                <span
                  key={i}
                  ref={(el) => {
                    charRefs.current[i] = el
                  }}
                  className={cls}
                >
                  {char}
                </span>
              )
            })}
          </span>
        ))}
      </div>

      <input
        ref={inputRef}
        value={typed}
        disabled={!active}
        aria-label="Type the passage here"
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="done"
        className="absolute inset-0 h-full w-full cursor-text rounded-2xl opacity-0 disabled:cursor-default"
        onChange={(e) => onInput(e.target.value)}
        onPaste={(e) => e.preventDefault()}
        onDrop={(e) => e.preventDefault()}
        onKeyDown={(e) => BLOCKED_KEYS.has(e.key) && e.preventDefault()}
        onSelect={(e) => {
          // Keep the cursor at the end so edits only ever happen there.
          const el = e.currentTarget
          if (el.selectionStart !== el.value.length) el.setSelectionRange(el.value.length, el.value.length)
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />

      {active && !focused && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-2xl bg-bg/70 font-sans text-base text-ink backdrop-blur-[2px]">
          Click here or press any key to keep typing
        </div>
      )}
    </div>
  )
}
