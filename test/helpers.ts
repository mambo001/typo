import { runInDurableObject } from 'cloudflare:test'
import { env, exports } from 'cloudflare:workers'
import type { ClientMessage, Me, RoomSnapshot, ServerMessage } from '../shared/protocol.ts'
import { matchmakerStub } from '../worker/index.ts'

export const BASE = 'http://example.com'

// Sends a request through the Worker's default export, as a browser would.
export function call(path: string, init?: RequestInit): Promise<Response> {
  const worker = exports.default
  if (!worker) throw new Error('Worker has no default export')
  // Each request comes from its own address unless the test picks one, so
  // per-IP rate limits only trip in the tests that are about them.
  const headers = new Headers(init?.headers)
  if (!headers.has('CF-Connecting-IP')) headers.set('CF-Connecting-IP', `test-${crypto.randomUUID()}`)
  return worker.fetch(new Request(`${BASE}${path}`, { ...init, headers }))
}

// Forgets every tracked room, so each test starts with all slots free.
export async function clearRooms(): Promise<void> {
  await runInDurableObject(matchmakerStub(env), (instance) => {
    const state = instance as unknown as { rooms: Record<string, unknown>; open: unknown }
    state.rooms = {}
    state.open = null
  })
}

export async function newGuest(): Promise<{ me: Me; cookie: string }> {
  const res = await call('/api/me')
  const cookie = res.headers.get('set-cookie')!.split(';')[0]
  return { me: await res.json<Me>(), cookie }
}

export interface TestSocket {
  ws: WebSocket
  messages: ServerMessage[]
  closed: Promise<number>
  send(msg: ClientMessage): void
  // Resolves with the first message (already received or future) that matches.
  next<T extends ServerMessage>(match: (m: ServerMessage) => m is T): Promise<T>
  nextState(match?: (s: RoomSnapshot) => boolean): Promise<RoomSnapshot>
}

export async function connect(roomId: string, cookie: string): Promise<TestSocket> {
  const res = await call(`/api/rooms/${roomId}/ws`, { headers: { Upgrade: 'websocket', cookie } })
  const ws = res.webSocket
  if (!ws) throw new Error(`No WebSocket, status ${res.status}`)

  const messages: ServerMessage[] = []
  let cursor = 0
  let wake: (() => void) | null = null
  ws.addEventListener('message', (e) => {
    messages.push(JSON.parse(e.data as string) as ServerMessage)
    wake?.()
  })
  const closed = new Promise<number>((resolve) => ws.addEventListener('close', (e) => resolve(e.code)))
  ws.accept()

  const socket: TestSocket = {
    ws,
    messages,
    closed,
    send: (msg) => ws.send(JSON.stringify(msg)),
    async next(match) {
      const deadline = Date.now() + 3000
      for (;;) {
        while (cursor < messages.length) {
          const m = messages[cursor++]
          if (match(m)) return m
        }
        if (Date.now() > deadline) throw new Error('Timed out waiting for a message')
        await new Promise<void>((resolve) => {
          wake = resolve
          setTimeout(resolve, 50)
        })
      }
    },
    async nextState(match = () => true) {
      const isState = (m: ServerMessage): m is Extract<ServerMessage, { t: 'state' }> =>
        m.t === 'state' && match(m.state)
      return (await socket.next(isState)).state
    },
  }
  return socket
}
