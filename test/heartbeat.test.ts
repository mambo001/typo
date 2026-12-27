import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PING_MS, PONG_TIMEOUT_MS, startHeartbeat } from '../src/lib/heartbeat.ts'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('heartbeat', () => {
  it('stays quiet while every ping is answered', () => {
    const ping = vi.fn(() => void setTimeout(() => beat.heard(), 50))
    const onSilence = vi.fn()
    const beat = startHeartbeat(ping, onSilence)
    vi.advanceTimersByTime(PING_MS * 5 + PONG_TIMEOUT_MS)
    expect(ping).toHaveBeenCalledTimes(5)
    expect(onSilence).not.toHaveBeenCalled()
    beat.stop()
  })

  it('reports silence once, then stops pinging', () => {
    const ping = vi.fn()
    const onSilence = vi.fn()
    startHeartbeat(ping, onSilence)
    vi.advanceTimersByTime(PING_MS + PONG_TIMEOUT_MS - 1)
    expect(onSilence).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onSilence).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(PING_MS * 3)
    expect(onSilence).toHaveBeenCalledTimes(1)
    expect(ping).toHaveBeenCalledTimes(1)
  })

  it('does nothing after being stopped mid-wait', () => {
    const onSilence = vi.fn()
    const beat = startHeartbeat(() => {}, onSilence)
    vi.advanceTimersByTime(PING_MS + 1)
    beat.stop()
    vi.advanceTimersByTime(PING_MS * 3)
    expect(onSilence).not.toHaveBeenCalled()
  })
})
