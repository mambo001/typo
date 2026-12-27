import { correctPrefix } from '../../shared/scoring.ts'

// How many wrong characters can pile up before the player has to fix them.
export const MAX_WRONG = 8

export interface TypingState {
  typed: string
  // Total mistyped keystrokes, including ones that were later corrected.
  errors: number
}

export const EMPTY_TYPING: TypingState = { typed: '', errors: 0 }

// Applies a new input value to the typing state. Pure, so it is easy to test.
export function applyInput(state: TypingState, target: string, value: string): TypingState {
  let next = value.slice(0, target.length)
  const prefix = correctPrefix(target, next)
  if (next.length - prefix > MAX_WRONG) next = next.slice(0, prefix + MAX_WRONG)
  if (next === state.typed) return state

  let errors = state.errors
  // Only characters added past the point where the old and new text agree count.
  const shared = correctPrefix(state.typed, next)
  for (let i = shared; i < next.length; i++) {
    if (next[i] !== target[i]) errors++
  }
  return { typed: next, errors }
}

export function typingPos(state: TypingState, target: string): number {
  return correctPrefix(target, state.typed)
}
