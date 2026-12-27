import { exports } from 'cloudflare:workers'
import type { Me } from '../shared/protocol.ts'

export const BASE = 'http://example.com'

// Sends a request through the Worker's default export, as a browser would.
export function call(path: string, init?: RequestInit): Promise<Response> {
  const worker = exports.default
  if (!worker) throw new Error('Worker has no default export')
  return worker.fetch(new Request(`${BASE}${path}`, init))
}

export async function newGuest(): Promise<{ me: Me; cookie: string }> {
  const res = await call('/api/me')
  const cookie = res.headers.get('set-cookie')!.split(';')[0]
  return { me: await res.json<Me>(), cookie }
}
