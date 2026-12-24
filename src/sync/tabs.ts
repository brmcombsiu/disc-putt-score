import { NS } from '../config/site'
import { randomId } from './codes'
import type { SyncAdapter } from './adapter'

interface Envelope { from: string; to?: string; type: 'here' | 'bye' | 'data'; data?: unknown }

/** Keeps several tabs on one device in step. */
export const tabsAdapter: SyncAdapter = {
  kind: 'tabs',
  remote: false,
  connect: async ({ room }, h) => {
    const channel = new BroadcastChannel(`${NS}:event:${room}`)
    const me = randomId(8)
    const peers = new Set<string>()
    const post = (e: Omit<Envelope, 'from'>) => channel.postMessage({ from: me, ...e } satisfies Envelope)
    channel.onmessage = (msg: MessageEvent<Envelope>) => {
      const { from, to, type, data } = msg.data
      if (to && to !== me) return
      if (type === 'bye') {
        if (peers.delete(from)) h.onPeerLeft(from)
        return
      }
      if (!peers.has(from)) {
        peers.add(from)
        if (type === 'here' && !to) post({ type: 'here', to: from })
        h.onPeer(from)
      }
      if (type === 'data') h.onMessage(from, data)
    }
    post({ type: 'here' })
    h.onState('online')
    return {
      send: (data, to) => post({ type: 'data', data, ...(to ? { to } : {}) }),
      close: () => {
        post({ type: 'bye' })
        channel.close()
      },
    }
  },
}
