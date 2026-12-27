import { DurableObject } from 'cloudflare:workers'
import { EMPTY_ROOM_GRACE_MS, MAX_ACTIVE_ROOMS, MAX_PLAYERS, type RoomKind } from '../shared/protocol.ts'
import { randomCode } from './ids.ts'
import type { RaceRoom } from './race-room.ts'

interface TrackedRoom {
  kind: RoomKind
  // Who created a private room. Null for public rooms.
  ownerId: string | null
  // When the last player left, or null while someone is connected.
  emptySince: number | null
}

interface OpenRoom {
  roomId: string
  // Players sent to this room so far. Some may never connect, which only
  // means the room is retired a little early.
  seats: string[]
}

const ROOMS_KEY = 'rooms'
const OPEN_KEY = 'open'

/**
 * Single instance that hands out rooms. It keeps a registry of every live
 * room so the total can be capped, and points quick-race players at the
 * public room that is currently filling. It holds no sockets: players
 * connect to the rooms themselves.
 */
export class Matchmaker extends DurableObject<Env> {
  private rooms: Record<string, TrackedRoom>
  private open: OpenRoom | null

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.rooms = ctx.storage.kv.get<Record<string, TrackedRoom>>(ROOMS_KEY) ?? {}
    const open = ctx.storage.kv.get<OpenRoom>(OPEN_KEY)
    // Older versions stored a plain count instead of the list.
    this.open = open?.seats ? open : null
  }

  // Returns a private room for this player, or null when every slot is taken.
  // A player who already has a live room gets that one back instead of a new one.
  async createPrivate(ownerId: string): Promise<string | null> {
    await this.prune()
    const existing = Object.entries(this.rooms).find(([, r]) => r.ownerId === ownerId)
    if (existing) return existing[0]
    if (this.isFull()) return null
    return this.track(randomCode(6), 'private', ownerId)
  }

  // Returns the public room to join, or null when every slot is taken.
  async findRoom(playerId: string): Promise<string | null> {
    await this.prune()
    if (this.open && this.rooms[this.open.roomId]) {
      const { roomId, seats } = this.open
      if (seats.includes(playerId)) return roomId
      if (seats.length < MAX_PLAYERS) {
        seats.push(playerId)
        this.save()
        return roomId
      }
    }
    if (this.isFull()) return null
    const roomId = await this.track(`pub-${randomCode(12)}`, 'public', null)
    this.open = { roomId, seats: [playerId] }
    this.save()
    return roomId
  }

  // Called by a room when it stops accepting players.
  roomClosed(roomId: string): void {
    if (this.open?.roomId !== roomId) return
    this.open = null
    this.save()
  }

  // Called by a room when its first player connects or its last one leaves.
  roomOccupancy(roomId: string, occupied: boolean): void {
    const room = this.rooms[roomId]
    if (!room) return
    room.emptySince = occupied ? null : Date.now()
    this.save()
  }

  // Called by a room that has shut itself down.
  roomReleased(roomId: string): void {
    if (!this.rooms[roomId]) return
    this.forget(roomId)
    this.save()
  }

  activeRooms(): number {
    return Object.keys(this.rooms).length
  }

  private isFull(): boolean {
    return this.activeRooms() >= MAX_ACTIVE_ROOMS
  }

  private async track(roomId: string, kind: RoomKind, ownerId: string | null): Promise<string> {
    await this.roomStub(roomId).init(roomId, kind)
    // Starts out "empty" so a room nobody ever joins is reclaimed too.
    this.rooms[roomId] = { kind, ownerId, emptySince: Date.now() }
    this.save()
    return roomId
  }

  // Shuts down rooms that have sat empty past the grace period, freeing their slots.
  private async prune(): Promise<void> {
    const now = Date.now()
    const stale = Object.entries(this.rooms).filter(
      ([, r]) => r.emptySince !== null && now - r.emptySince > EMPTY_ROOM_GRACE_MS,
    )
    for (const [roomId] of stale) {
      // The room has the final say: someone may have joined in the meantime.
      if (await this.roomStub(roomId).closeIfEmpty()) this.forget(roomId)
      else if (this.rooms[roomId]) this.rooms[roomId].emptySince = null
    }
    // A room whose "everyone left" notice got lost would hold its slot for good,
    // so check on the supposedly busy ones before turning anybody away.
    if (this.isFull()) {
      for (const [roomId, room] of Object.entries(this.rooms)) {
        if (room.emptySince === null && !(await this.roomStub(roomId).isOccupied())) room.emptySince = now
      }
    }
    this.save()
  }

  private forget(roomId: string): void {
    delete this.rooms[roomId]
    if (this.open?.roomId === roomId) this.open = null
  }

  private roomStub(roomId: string): DurableObjectStub<RaceRoom> {
    return (this.env.RACE_ROOM as unknown as DurableObjectNamespace<RaceRoom>).getByName(roomId)
  }

  private save(): void {
    this.ctx.storage.kv.put(ROOMS_KEY, this.rooms)
    if (this.open) this.ctx.storage.kv.put(OPEN_KEY, this.open)
    else this.ctx.storage.kv.delete(OPEN_KEY)
  }
}
