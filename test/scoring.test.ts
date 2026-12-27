import { describe, expect, it } from 'vitest'
import {
  accuracy,
  checkProgress,
  cleanName,
  correctPrefix,
  maxPlausiblePos,
  wpm,
} from '../shared/scoring.ts'

describe('wpm', () => {
  it('counts five characters as a word', () => {
    expect(wpm(300, 60_000)).toBe(60)
    expect(wpm(250, 30_000)).toBe(100)
  })
  it('is zero without progress or time', () => {
    expect(wpm(0, 1000)).toBe(0)
    expect(wpm(10, 0)).toBe(0)
  })
})

describe('accuracy', () => {
  it('is 1 with no errors and drops with mistakes', () => {
    expect(accuracy(100, 0)).toBe(1)
    expect(accuracy(90, 10)).toBe(0.9)
  })
  it('ignores negative error counts', () => {
    expect(accuracy(100, -5)).toBe(1)
  })
})

describe('checkProgress', () => {
  it('accepts honest progress', () => {
    expect(checkProgress({ pos: 50, errors: 2 }, 200, 10_000)).toEqual({ ok: true, pos: 50, errors: 2 })
  })
  it('rejects progress faster than the speed cap', () => {
    const limit = maxPlausiblePos(1000)
    expect(checkProgress({ pos: limit, errors: 0 }, 500, 1000).ok).toBe(true)
    expect(checkProgress({ pos: limit + 1, errors: 0 }, 500, 1000).ok).toBe(false)
  })
  it('rejects an instant finish', () => {
    expect(checkProgress({ pos: 200, errors: 0 }, 200, 100).ok).toBe(false)
  })
  it('rejects malformed input', () => {
    expect(checkProgress({ pos: '5', errors: 0 }, 200, 5000).ok).toBe(false)
    expect(checkProgress({ pos: 1.5, errors: 0 }, 200, 5000).ok).toBe(false)
    expect(checkProgress({ pos: -1, errors: 0 }, 200, 5000).ok).toBe(false)
    expect(checkProgress({ pos: 201, errors: 0 }, 200, 600_000).ok).toBe(false)
    expect(checkProgress({ pos: 5, errors: -1 }, 200, 5000).ok).toBe(false)
    expect(checkProgress({ pos: 5, errors: 0 }, 200, -1).ok).toBe(false)
  })
})

describe('cleanName', () => {
  it('trims and collapses whitespace', () => {
    expect(cleanName('  Swift   Otter ')).toBe('Swift Otter')
  })
  it('rejects bad names', () => {
    expect(cleanName('a')).toBeNull()
    expect(cleanName('x'.repeat(21))).toBeNull()
    expect(cleanName('<script>')).toBeNull()
    expect(cleanName(42)).toBeNull()
  })
})

describe('correctPrefix', () => {
  it('stops at the first mistake', () => {
    expect(correctPrefix('hello world', 'hello')).toBe(5)
    expect(correctPrefix('hello world', 'helxo')).toBe(3)
    expect(correctPrefix('hi', 'hi there')).toBe(2)
  })
})
