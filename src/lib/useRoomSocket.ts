import { useCallback, useEffect, useReducer, useRef } from 'react'
import {
  CLOSE_IDLE,
  CLOSE_REPLACED,
  CLOSE_ROOM_FULL,
  CLOSE_ROOM_LOCKED,
  type ClientMessage,
  type RoomSnapshot,
  type ServerMessage,
} from '../../shared/protocol.ts'
import { startHeartbeat } from './heartbeat.ts'

export type SocketStatus = 'connecting' | 'open' | 'reconnecting' | 'refused' | 'lost'

export interface RoomConnection {
  status: SocketStatus
  // Why the room refused us, when status is "refused".
  closeCode: number | null
  you: string | null
  state: RoomSnapshot | null
  // Add to Date.now() to get the server's clock.
  clockOffset: number
  send: (msg: ClientMessage) => void
}

type State = Omit<RoomConnection, 'send'>

type Action =
  | { type: 'status'; status: SocketStatus; closeCode?: number }
  | { type: 'message'; msg: ServerMessage; receivedAt: number }

const INITIAL: State = { status: 'connecting', closeCode: null, you: null, state: null, clockOffset: 0 }

function reducer(state: State, action: Action): State {
  if (action.type === 'status') {
    return { ...state, status: action.status, closeCode: action.closeCode ?? null }
  }
  const { msg } = action
  switch (msg.t) {
    case 'state':
      return {
        ...state,
        status: 'open',
        you: msg.you,
        state: msg.state,
        clockOffset: msg.state.serverNow - action.receivedAt,
      }
    case 'progress': {
      if (!state.state) return state
      const byId = new Map(msg.players.map((p) => [p.id, p]))
      return {
        ...state,
        state: {
          ...state.state,
          players: state.state.players.map((p) => {
            const update = byId.get(p.id)
            return update && !p.finished ? { ...p, pos: update.pos, wpm: update.wpm } : p
          }),
        },
      }
    }
    default:
      return state
  }
}

const FINAL_CODES = new Set([CLOSE_ROOM_FULL, CLOSE_ROOM_LOCKED, CLOSE_REPLACED, CLOSE_IDLE])
const MAX_RETRIES = 6

// Keeps a WebSocket open to a race room, reconnecting after network drops.
export function useRoomSocket(roomId: string, enabled: boolean): RoomConnection {
  const [state, dispatch] = useReducer(reducer, INITIAL)
  const socketRef = useRef<WebSocket | null>(null)

  useEffect(() => {
    if (!enabled) return
    let stopped = false
    let retries = 0
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let heartbeat: ReturnType<typeof startHeartbeat> | undefined

    const open = () => {
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
      const ws = new WebSocket(`${scheme}://${location.host}/api/rooms/${roomId}/ws`)
      socketRef.current = ws

      let refused = false
      let gone = false
      const handleGone = (code: number) => {
        if (gone) return
        gone = true
        heartbeat?.stop()
        if (stopped || refused) return
        if (FINAL_CODES.has(code)) {
          dispatch({ type: 'status', status: 'refused', closeCode: code })
        } else if (retries >= MAX_RETRIES) {
          dispatch({ type: 'status', status: 'lost' })
        } else {
          dispatch({ type: 'status', status: 'reconnecting' })
          retryTimer = setTimeout(open, Math.min(4000, 300 * 2 ** retries++))
        }
      }

      ws.onopen = () => {
        heartbeat = startHeartbeat(
          () => ws.readyState === WebSocket.OPEN && ws.send('ping'),
          () => {
            ws.close()
            // On a dead connection the close event can take a minute to fire.
            handleGone(1006)
          },
        )
      }
      ws.onmessage = (event) => {
        if (gone) return
        heartbeat?.heard()
        if (event.data === 'pong') return
        retries = 0
        const msg = JSON.parse(event.data as string) as ServerMessage
        if (msg.t === 'refused') {
          refused = true
          dispatch({ type: 'status', status: 'refused', closeCode: msg.code })
          ws.close(1000, 'refused')
          return
        }
        dispatch({ type: 'message', msg, receivedAt: Date.now() })
      }
      ws.onclose = (event) => handleGone(event.code)
    }
    open()

    return () => {
      stopped = true
      clearTimeout(retryTimer)
      heartbeat?.stop()
      socketRef.current?.close(1000, 'left')
      socketRef.current = null
    }
  }, [roomId, enabled])

  const send = useCallback((msg: ClientMessage) => {
    const ws = socketRef.current
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg))
  }, [])

  return { ...state, send }
}
