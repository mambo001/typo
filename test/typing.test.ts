import { describe, expect, it } from 'vitest'
import { applyInput, EMPTY_TYPING, MAX_WRONG, typingPos } from '../src/lib/typing.ts'

const TARGET = 'the quick brown fox'

function type(values: string[]) {
  return values.reduce((state, value) => applyInput(state, TARGET, value), EMPTY_TYPING)
}

describe('typing engine', () => {
  it('tracks correct progress', () => {
    const state = type(['t', 'th', 'the', 'the '])
    expect(typingPos(state, TARGET)).toBe(4)
    expect(state.errors).toBe(0)
  })

  it('counts a mistake once and keeps it after correction', () => {
    const state = type(['t', 'tx', 't', 'th'])
    expect(typingPos(state, TARGET)).toBe(2)
    expect(state.errors).toBe(1)
  })

  it('does not advance past a mistake', () => {
    const state = type(['t', 'tx', 'txe'])
    expect(typingPos(state, TARGET)).toBe(1)
    expect(state.typed).toBe('txe')
    // The "e" is in the right column but sits after an error, so only the x counts.
    expect(state.errors).toBe(1)
  })

  it('caps how many wrong characters can pile up', () => {
    const state = applyInput(EMPTY_TYPING, TARGET, 'z'.repeat(MAX_WRONG + 5))
    expect(state.typed.length).toBe(MAX_WRONG)
  })

  it('never accepts more than the passage', () => {
    const state = applyInput(EMPTY_TYPING, TARGET, `${TARGET} and more`)
    expect(state.typed).toBe(TARGET)
    expect(typingPos(state, TARGET)).toBe(TARGET.length)
  })
})
