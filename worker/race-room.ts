import { DurableObject } from 'cloudflare:workers'
import {
  CLOSE_IDLE,
  CLOSE_REPLACED,
  CLOSE_ROOM_FULL,
  CLOSE_ROOM_LOCKED,
  COUNTDOWN_MS,
  MAX_PLAYERS,
  PUBLIC_WAIT_MS,
  RACE_MAX_MS,
  ROOM_IDLE_MS,
  STARTED_ROOM_GRACE_MS,
  type ClientMessage,
  type ErrorCode,
  type Phase,
  type PlayerView,
  type RoomInfo,
  type RoomKind,
  type RoomSnapshot,
  type ServerMessage,
} from '../shared/protocol.ts'
import { accuracy, checkProgress, wpm } from '../shared/scoring.ts'
import { saveRace } from './db.ts'
import type { Matchmaker } from './matchmaker.ts'
import { getPassage, randomPassage } from './passages.ts'

interface RoomPlayer {
  id: string
  name: string
  pos: number
  errors: number
  finishedAt: number | null
  place: number | null
  finalWpm: number | null
  finalAccuracy: number | null
}

interface Room {
  roomId: string
  kind: RoomKind
  phase: Phase
  hostId: string | null
  players: RoomPlayer[]
  passageId: string | null
  raceId: string | null
  startsAt: number | null
  endsAt: number | null
  lobbyEndsAt: number | null
  // When an untouched lobby or results screen gets shut down.
  idleAt: number | null
  // When a quick race that everyone left gets shut down.
  closeAt: number | null
  saved: boolean
}

// What each socket remembers across hibernation. Sockets that were turned
// away (room full or locked) carry a null player.
interface Attachment {
  playerId: string | null
}

const ROOM_KEY = 'room'
// Flood protection: a real client sends about four messages a second.
const MAX_MESSAGE_CHARS = 256
const MAX_MESSAGES_PER_SECOND = 30

/**
 * One race room. Everything structural (who is in the room, the phase, the
 * passage, finish results) is written to storage so it survives hibernation.
 * Live typing positions are only held in memory: clients send absolute
 * positions several times a second, so they repair themselves after a wake.
 */
export class RaceRoom extends DurableObject<Env> {
  private room: Room | null
  // Per-socket message counts for the current second. Fine to lose on hibernation.
  private traffic = new Map<WebSocket, { second: number; count: number }>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.room = ctx.storage.kv.get<Room>(ROOM_KEY) ?? null
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  // Creates the room if it does not exist yet. Safe to call repeatedly.
  async init(roomId: string, kind: RoomKind): Promise<void> {
    if (this.room) return
    this.room = {
      roomId,
      kind,
      phase: 'lobby',
      hostId: null,
      players: [],
      passageId: null,
      raceId: null,
      startsAt: null,
      endsAt: null,
      lobbyEndsAt: null,
      idleAt: null,
      closeAt: null,
      saved: false,
    }
    this.resetIdle()
    await this.arm()
    this.save()
  }

  isOccupied(): boolean {
    return this.connectedIds().size > 0
  }

  // Shuts the room down if nobody is connected. Returns whether it is gone.
  async closeIfEmpty(): Promise<boolean> {
    if (!this.room) return true
    if (this.connectedIds().size > 0) return false
    await this.shutDown(CLOSE_IDLE, false)
    return true
  }

  info(): RoomInfo | null {
    if (!this.room) return null
    const { roomId, kind, phase, players } = this.room
    return { roomId, kind, phase, playerCount: players.length }
  }

  async fetch(request: Request): Promise<Response> {
    const room = this.room
    if (!room) return new Response('Room not found', { status: 404 })
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket upgrade', { status: 426 })
    }
    const playerId = request.headers.get('x-player-id')
    const playerName = decodeURIComponent(request.headers.get('x-player-name') ?? '')
    if (!playerId || !playerName) return new Response('Missing player', { status: 400 })

    const now = Date.now()
    await this.tick(now)

    const { 0: client, 1: server } = new WebSocketPair()
    const existing = room.players.find((p) => p.id === playerId)
    const wasEmpty = this.connectedIds().size === 0

    if (!existing) {
      const joinable = room.phase === 'lobby' || (room.phase === 'finished' && room.kind === 'private')
      const refusal = !joinable ? CLOSE_ROOM_LOCKED : room.players.length >= MAX_PLAYERS ? CLOSE_ROOM_FULL : null
      if (refusal !== null) {
        // Accept, explain, then close, so the browser gets a readable reason
        // (a rejected handshake tells page scripts nothing). The message
        // matters because a close this early can be dropped by proxies.
        this.ctx.acceptWebSocket(server)
        server.serializeAttachment({ playerId: null } satisfies Attachment)
        this.send(server, { t: 'refused', code: refusal })
        server.close(refusal, 'cannot join')
        return new Response(null, { status: 101, webSocket: client })
      }
      room.players.push({
        id: playerId,
        name: playerName,
        pos: 0,
        errors: 0,
        finishedAt: null,
        place: null,
        finalWpm: null,
        finalAccuracy: null,
      })
    } else {
      existing.name = playerName
      // A player has one live connection; a new tab takes over from the old one.
      for (const old of this.ctx.getWebSockets(playerId)) {
        this.send(old, { t: 'refused', code: CLOSE_REPLACED })
        old.close(CLOSE_REPLACED, 'replaced')
      }
    }

    this.ctx.acceptWebSocket(server, [playerId])
    server.serializeAttachment({ playerId } satisfies Attachment)
    if (wasEmpty) await this.tellMatchmaker((m) => m.roomOccupancy(room.roomId, true))

    if (room.kind === 'public' && room.phase === 'lobby') {
      if (room.players.length >= MAX_PLAYERS) {
        await this.startCountdown(now)
      } else {
        room.lobbyEndsAt ??= now + PUBLIC_WAIT_MS
        this.resetIdle()
      }
    }
    room.closeAt = null
    await this.arm()

    this.fixHost()
    this.save()
    this.broadcastState()
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const room = this.room
    const { playerId } = ws.deserializeAttachment() as Attachment
    if (!room || !playerId) return
    if (this.isFlooding(ws, raw)) {
      ws.close(1008, 'too many messages')
      return
    }
    const player = room.players.find((p) => p.id === playerId)
    if (!player) return

    let msg: ClientMessage
    try {
      if (typeof raw !== 'string') throw new Error('binary')
      msg = JSON.parse(raw) as ClientMessage
    } catch {
      return this.sendError(ws, 'bad_message')
    }

    const now = Date.now()
    await this.tick(now)

    switch (msg?.t) {
      case 'start': {
        if (room.kind !== 'private' || room.phase !== 'lobby') return this.sendError(ws, 'not_allowed')
        if (room.hostId !== playerId) return this.sendError(ws, 'not_host')
        await this.startCountdown(now)
        this.broadcastState()
        return
      }
      case 'rematch': {
        if (room.kind !== 'private' || room.phase !== 'finished') return this.sendError(ws, 'not_allowed')
        if (room.hostId !== playerId) return this.sendError(ws, 'not_host')
        this.resetToLobby()
        this.resetIdle()
        await this.arm()
        this.save()
        this.broadcastState()
        return
      }
      case 'progress': {
        if (room.phase !== 'racing' || player.finishedAt !== null) return
        const passage = getPassage(room.passageId!)!
        const elapsed = now - room.startsAt!
        const check = checkProgress(msg, passage.text.length, elapsed)
        if (!check.ok) return this.sendError(ws, 'not_allowed')
        player.pos = check.pos
        player.errors = check.errors
        if (check.pos === passage.text.length) {
          await this.finishPlayer(player, passage.text.length, now)
        } else {
          this.broadcast({
            t: 'progress',
            players: room.players.map((p) => ({ id: p.id, pos: p.pos, wpm: this.liveWpm(p, now) })),
          })
        }
        return
      }
      default:
        return this.sendError(ws, 'bad_message')
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    // Complete the closing handshake when the client started it.
    try {
      if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) ws.close(code, reason)
      else ws.close()
    } catch {
      // Already closed.
    }
    await this.handleGone(ws)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.handleGone(ws)
  }

  async alarm(): Promise<void> {
    const room = this.room
    if (!room) return
    const now = Date.now()
    await this.tick(now)

    const resting = room.phase === 'lobby' || room.phase === 'finished'
    if (resting && room.idleAt !== null && now >= room.idleAt) {
      await this.shutDown(CLOSE_IDLE, true)
      return
    }
    if (room.closeAt && now >= room.closeAt && !this.isOccupied()) {
      await this.shutDown(CLOSE_IDLE, true)
      return
    }

    if (room.phase === 'lobby' && room.kind === 'public' && room.lobbyEndsAt !== null && now >= room.lobbyEndsAt) {
      if (this.connectedIds().size > 0) {
        await this.startCountdown(now)
      } else {
        room.lobbyEndsAt = null
        this.save()
        // The sockets went away without a close event, so nobody has said so yet.
        await this.tellMatchmaker((m) => m.roomOccupancy(room.roomId, false))
      }
      this.broadcastState()
    } else if (room.phase === 'racing' && now >= room.endsAt!) {
      await this.endRace()
    }
    await this.arm()
  }

  // Moves countdown to racing once the start time has passed. Called at the
  // top of every handler so the phase is right even if the alarm runs late.
  private async tick(now: number): Promise<void> {
    const room = this.room
    if (!room || room.phase !== 'countdown' || now < room.startsAt!) return
    room.phase = 'racing'
    this.save()
    await this.arm()
    this.broadcastState()
  }

  private async startCountdown(now: number): Promise<void> {
    const room = this.room!
    const passage = randomPassage(room.passageId)
    room.phase = 'countdown'
    room.passageId = passage.id
    room.raceId = crypto.randomUUID()
    room.startsAt = now + COUNTDOWN_MS
    room.endsAt = room.startsAt + RACE_MAX_MS
    room.lobbyEndsAt = null
    room.idleAt = null
    room.saved = false
    // Anyone who left before the start is not part of this race.
    const connected = this.connectedIds()
    room.players = room.players.filter((p) => connected.has(p.id))
    this.fixHost()
    this.save()
    await this.arm()
    // Stop the matchmaker from sending more players to a room that has locked.
    if (room.kind === 'public') await this.tellMatchmaker((m) => m.roomClosed(room.roomId))
  }

  private async tellMatchmaker(call: (m: DurableObjectStub<Matchmaker>) => unknown): Promise<void> {
    try {
      const ns = this.env.MATCHMAKER as unknown as DurableObjectNamespace<Matchmaker>
      await call(ns.getByName('global'))
    } catch (err) {
      // Not fatal: the matchmaker double-checks with the room before acting.
      console.error('Failed to notify matchmaker', err)
    }
  }

  // Restarts the clock on an untouched lobby or results screen.
  private resetIdle(): void {
    this.room!.idleAt = Date.now() + ROOM_IDLE_MS
  }

  // An object has a single alarm, so it always points at the earliest deadline.
  private async arm(): Promise<void> {
    const { phase, startsAt, endsAt, lobbyEndsAt, idleAt, closeAt } = this.room!
    const phaseEnd = phase === 'countdown' ? startsAt : phase === 'racing' ? endsAt : idleAt
    const deadlines = [phaseEnd, phase === 'lobby' ? lobbyEndsAt : null, closeAt].filter((t) => t != null)
    if (deadlines.length > 0) await this.ctx.storage.setAlarm(Math.min(...deadlines))
    else await this.ctx.storage.deleteAlarm()
  }

  // Closes every socket and erases the room, freeing its slot.
  private async shutDown(code: number, notify: boolean): Promise<void> {
    const roomId = this.room!.roomId
    this.room = null
    for (const ws of this.ctx.getWebSockets()) {
      this.send(ws, { t: 'refused', code })
      try {
        ws.close(code, 'room closed')
      } catch {
        // Already closed.
      }
    }
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
    if (notify) await this.tellMatchmaker((m) => m.roomReleased(roomId))
  }

  private isFlooding(ws: WebSocket, raw: string | ArrayBuffer): boolean {
    const size = typeof raw === 'string' ? raw.length : raw.byteLength
    if (size > MAX_MESSAGE_CHARS) return true
    const second = Math.floor(Date.now() / 1000)
    const seen = this.traffic.get(ws)
    if (!seen || seen.second !== second) {
      this.traffic.set(ws, { second, count: 1 })
      return false
    }
    return ++seen.count > MAX_MESSAGES_PER_SECOND
  }

  private async finishPlayer(player: RoomPlayer, passageLength: number, now: number): Promise<void> {
    const room = this.room!
    player.finishedAt = now
    player.place = room.players.filter((p) => p.finishedAt !== null).length
    player.finalWpm = wpm(passageLength, now - room.startsAt!)
    player.finalAccuracy = accuracy(passageLength, player.errors)
    this.save()
    if (this.everyoneHereFinished()) await this.endRace()
    else this.broadcastState()
  }

  private async endRace(): Promise<void> {
    const room = this.room!
    room.phase = 'finished'
    this.resetIdle()
    await this.arm()
    this.save()
    this.broadcastState()

    if (room.saved) return
    try {
      await saveRace(this.env.DB, {
        raceId: room.raceId!,
        roomId: room.roomId,
        kind: room.kind,
        passageId: room.passageId!,
        startedAt: room.startsAt!,
        results: room.players
          .filter((p) => p.finishedAt !== null)
          .map((p) => ({
            playerId: p.id,
            wpm: p.finalWpm!,
            accuracy: p.finalAccuracy!,
            place: p.place!,
            durationMs: p.finishedAt! - room.startsAt!,
            finishedAt: p.finishedAt!,
          })),
      })
      room.saved = true
      this.save()
    } catch (err) {
      console.error('Failed to save race', room.raceId, err)
    }
  }

  private resetToLobby(): void {
    const room = this.room!
    const connected = this.connectedIds()
    room.phase = 'lobby'
    room.players = room.players
      .filter((p) => connected.has(p.id))
      .map((p) => ({ ...p, pos: 0, errors: 0, finishedAt: null, place: null, finalWpm: null, finalAccuracy: null }))
    room.raceId = null
    room.startsAt = null
    room.endsAt = null
    this.fixHost()
    this.save()
  }

  private async handleGone(ws: WebSocket): Promise<void> {
    const room = this.room
    const { playerId } = (ws.deserializeAttachment() ?? { playerId: null }) as Attachment
    this.traffic.delete(ws)
    if (!room || !playerId) return
    // Another tab for the same player may still be connected.
    if (this.connectedIds(ws).has(playerId)) return
    if (this.connectedIds(ws).size === 0) await this.tellMatchmaker((m) => m.roomOccupancy(room.roomId, false))

    const now = Date.now()
    await this.tick(now)

    if (room.phase === 'lobby') {
      room.players = room.players.filter((p) => p.id !== playerId)
      if (room.players.length === 0) room.lobbyEndsAt = null
    } else if (room.kind === 'public' && this.connectedIds(ws).size === 0) {
      room.closeAt = now + STARTED_ROOM_GRACE_MS
    }
    await this.arm()
    this.fixHost(ws)
    this.save()

    if (room.phase === 'racing' && this.connectedIds(ws).size > 0 && this.everyoneHereFinished(ws)) {
      await this.endRace()
    } else {
      this.broadcastState(ws)
    }
  }

  // Ids of players with an open socket, optionally ignoring one that is closing.
  private connectedIds(except?: WebSocket): Set<string> {
    const ids = new Set<string>()
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || ws.readyState !== WebSocket.OPEN) continue
      const { playerId } = (ws.deserializeAttachment() ?? { playerId: null }) as Attachment
      if (playerId) ids.add(playerId)
    }
    return ids
  }

  private everyoneHereFinished(except?: WebSocket): boolean {
    const connected = this.connectedIds(except)
    return this.room!.players.filter((p) => connected.has(p.id)).every((p) => p.finishedAt !== null)
  }

  // Keeps the host role on someone who is actually in the room.
  private fixHost(except?: WebSocket): void {
    const room = this.room!
    const connected = this.connectedIds(except)
    if (room.hostId && connected.has(room.hostId)) return
    room.hostId = room.players.find((p) => connected.has(p.id))?.id ?? null
  }

  private liveWpm(player: RoomPlayer, now: number): number {
    const room = this.room!
    if (player.finalWpm !== null) return player.finalWpm
    if (room.startsAt === null || now <= room.startsAt) return 0
    return wpm(player.pos, Math.min(now, room.endsAt!) - room.startsAt)
  }

  private snapshot(now: number, except?: WebSocket): RoomSnapshot {
    const room = this.room!
    const connected = this.connectedIds(except)
    const players: PlayerView[] = room.players.map((p) => ({
      id: p.id,
      name: p.name,
      connected: connected.has(p.id),
      pos: p.pos,
      wpm: this.liveWpm(p, now),
      finished: p.finishedAt !== null,
      place: p.place,
      accuracy: p.finalAccuracy,
    }))
    return {
      roomId: room.roomId,
      kind: room.kind,
      phase: room.phase,
      hostId: room.hostId,
      players,
      passage: room.phase === 'lobby' || !room.passageId ? null : (getPassage(room.passageId) ?? null),
      startsAt: room.startsAt,
      endsAt: room.endsAt,
      lobbyEndsAt: room.lobbyEndsAt,
      serverNow: now,
    }
  }

  private broadcastState(except?: WebSocket): void {
    const state = this.snapshot(Date.now(), except)
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue
      const { playerId } = (ws.deserializeAttachment() ?? { playerId: null }) as Attachment
      if (playerId) this.send(ws, { t: 'state', you: playerId, state })
    }
  }

  private broadcast(msg: ServerMessage): void {
    const text = JSON.stringify(msg)
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text)
      } catch {
        // Socket is closing; its close handler cleans up.
      }
    }
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(JSON.stringify(msg))
    } catch {
      // Socket is closing; its close handler cleans up.
    }
  }

  private sendError(ws: WebSocket, code: ErrorCode): void {
    this.send(ws, { t: 'error', code })
  }

  private save(): void {
    this.ctx.storage.kv.put(ROOM_KEY, this.room)
  }
}
