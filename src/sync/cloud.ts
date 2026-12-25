import type { SyncAdapter, SyncConnection, SyncHandlers } from './adapter'

const PING_MS = 20_000
const PONG_MS = 10_000
const MAX_WAIT_MS = 20_000

/**
 * One WebSocket to the event's room on the server. The room acts as a phone that is always awake,
 * so scorers never need to be online at the same moment. Reconnects by itself.
 */
export const cloudAdapter = (origin = location.origin): SyncAdapter => ({
  kind: 'cloud',
  remote: true,
  connect: ({ room }, h: SyncHandlers): Promise<SyncConnection> => {
    let ws: WebSocket | null = null
    let closed = false
    let fails = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    let ping: ReturnType<typeof setInterval> | undefined
    let pong: ReturnType<typeof setTimeout> | undefined
    const quiet = () => { clearInterval(ping); clearTimeout(pong); pong = undefined }

    const open = () => {
      h.onState('connecting')
      const s = new WebSocket(`${origin.replace(/^http/, 'ws')}/api/room/${room}`)
      ws = s
      let joined = false
      let over = false
      const lost = (code = 0) => {
        if (over) return
        over = true
        quiet()
        if (joined) h.onPeerLeft('cloud')
        if (closed) return
        if (code === 4410) return h.onState('error', 'This event was deleted online. Scores on this phone are still here.')
        if (code === 4429) h.onState('connecting', 'This event is full right now. Trying again soon.')
        else h.onState('connecting', '')
        const wait = Math.min(MAX_WAIT_MS, 500 * 2 ** fails++)
        // Spread out, so a whole league doesn't reconnect in the same instant.
        retry = setTimeout(open, wait / 2 + Math.random() * wait)
      }
      s.onopen = () => {
        joined = true
        h.onState('online', '')
        h.onPeer('cloud')
        ping = setInterval(() => {
          if (pong) return
          s.send('ping')
          // A dead mobile connection can look open for minutes; this notices.
          pong = setTimeout(() => { lost(); s.close() }, PONG_MS)
        }, PING_MS)
      }
      s.onmessage = (e: MessageEvent) => {
        clearTimeout(pong)
        pong = undefined
        if (e.data === 'pong' || typeof e.data !== 'string') return
        fails = 0
        try {
          h.onMessage('cloud', JSON.parse(e.data))
        } catch {
          // Not one of ours.
        }
      }
      s.onclose = (e) => lost(e.code)
      s.onerror = () => { if (s.readyState !== WebSocket.OPEN) lost() }
    }
    open()
    return Promise.resolve({
      send: (data) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)) },
      close: () => { closed = true; clearTimeout(retry); quiet(); ws?.close() },
    })
  },
})
