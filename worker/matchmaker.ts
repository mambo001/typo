import { DurableObject } from 'cloudflare:workers'
import { MAX_PLAYERS } from '../shared/protocol.ts'
import type { RaceRoom } from './race-room.ts'

interface OpenRoom {
  roomId: string
  // Players sent to this room so far. Some may never connect, which only
  // means the room is retired a little early.
  reserved: number
}

const OPEN_KEY = 'open'
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

function publicRoomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return `pub-${Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')}`
}

/**
 * Single instance that points quick-race players at the public room that is
 * currently filling. It holds no sockets: players connect to the room itself.
 */
export class Matchmaker extends DurableObject<Env> {
  private open: OpenRoom | null

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.open = ctx.storage.kv.get<OpenRoom>(OPEN_KEY) ?? null
  }

  async findRoom(): Promise<string> {
    if (this.open && this.open.reserved < MAX_PLAYERS) {
      this.open.reserved++
      this.ctx.storage.kv.put(OPEN_KEY, this.open)
      return this.open.roomId
    }
    const roomId = publicRoomId()
    const rooms = this.env.RACE_ROOM as unknown as DurableObjectNamespace<RaceRoom>
    await rooms.getByName(roomId).init(roomId, 'public')
    this.open = { roomId, reserved: 1 }
    this.ctx.storage.kv.put(OPEN_KEY, this.open)
    return roomId
  }

  // Called by a room when it stops accepting players.
  roomClosed(roomId: string): void {
    if (this.open?.roomId !== roomId) return
    this.open = null
    this.ctx.storage.kv.delete(OPEN_KEY)
  }
}
