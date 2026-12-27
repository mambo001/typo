import { NAME_MAX, NAME_MIN } from './protocol.ts'

// A "word" is five characters, the usual convention for typing speed.
const CHARS_PER_WORD = 5

// Fastest speed the server accepts. Above the best human bursts on record,
// so real players never hit it.
export const MAX_WPM = 300
// Slack for network jitter when checking progress against the clock.
export const SPEED_GRACE_MS = 750

export function wpm(chars: number, elapsedMs: number): number {
  if (chars <= 0 || elapsedMs <= 0) return 0
  return chars / CHARS_PER_WORD / (elapsedMs / 60_000)
}

export function accuracy(passageLength: number, errors: number): number {
  if (passageLength <= 0) return 1
  const safeErrors = Math.max(0, errors)
  return passageLength / (passageLength + safeErrors)
}

// The furthest position a player could honestly have reached after elapsedMs.
export function maxPlausiblePos(elapsedMs: number): number {
  if (elapsedMs < 0) return 0
  const charsPerMs = (MAX_WPM * CHARS_PER_WORD) / 60_000
  return Math.ceil((elapsedMs + SPEED_GRACE_MS) * charsPerMs)
}

export type ProgressCheck = { ok: true; pos: number; errors: number } | { ok: false }

export function checkProgress(
  input: { pos: unknown; errors: unknown },
  passageLength: number,
  elapsedMs: number,
): ProgressCheck {
  const { pos, errors } = input
  if (typeof pos !== 'number' || !Number.isInteger(pos)) return { ok: false }
  if (typeof errors !== 'number' || !Number.isInteger(errors)) return { ok: false }
  if (pos < 0 || pos > passageLength || errors < 0) return { ok: false }
  if (elapsedMs < 0) return { ok: false }
  if (pos > maxPlausiblePos(elapsedMs)) return { ok: false }
  return { ok: true, pos, errors }
}

// Returns the cleaned name, or null if it is not acceptable.
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.replace(/\s+/g, ' ').trim()
  if (name.length < NAME_MIN || name.length > NAME_MAX) return null
  if (!/^[\p{L}\p{N} _.-]+$/u.test(name)) return null
  return name
}

// Length of the leading part of `typed` that matches `target`.
export function correctPrefix(target: string, typed: string): number {
  const max = Math.min(target.length, typed.length)
  let i = 0
  while (i < max && target[i] === typed[i]) i++
  return i
}
