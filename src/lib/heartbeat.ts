export const PING_MS = 30_000
export const PONG_TIMEOUT_MS = 5_000

// Pings on a timer and reports when nothing comes back. A connection can die
// without either side being told, and then this silence is the only sign.
export function startHeartbeat(ping: () => void, onSilence: () => void) {
  let waiting: ReturnType<typeof setTimeout> | undefined
  const heard = () => {
    if (waiting !== undefined) clearTimeout(waiting)
    waiting = undefined
  }
  const timer = setInterval(() => {
    ping()
    waiting ??= setTimeout(() => {
      stop()
      onSilence()
    }, PONG_TIMEOUT_MS)
  }, PING_MS)
  const stop = () => {
    clearInterval(timer)
    heard()
  }
  // Any message proves the connection works, not only a pong.
  return { heard, stop }
}
