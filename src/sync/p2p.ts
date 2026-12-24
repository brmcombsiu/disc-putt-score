import { NS } from '../config/site'
import type { SyncAdapter } from './adapter'

/**
 * WebRTC between phones. Public Nostr relays only introduce the phones to each other (that
 * traffic is encrypted with the viewer code); scores then travel directly between them.
 */
export const p2pAdapter: SyncAdapter = {
  kind: 'p2p',
  remote: true,
  connect: async (info, h) => {
    h.onState('connecting')
    const { joinRoom } = await import('trystero')
    const room = joinRoom(
      {
        appId: NS,
        password: info.room,
        identity: 'none',
        ...(info.turn ? { turnConfig: [info.turn] } : {}),
        ...(info.relays?.length ? { relayConfig: { urls: info.relays } } : {}),
      },
      info.room,
    )
    const action = room.makeAction<string>('m')
    const peers = new Set<string>()
    room.onPeerJoin(({ peerId }) => {
      peers.add(peerId)
      h.onState('online', '')
      h.onPeer(peerId)
    })
    room.onPeerLeave(({ peerId }) => {
      peers.delete(peerId)
      h.onPeerLeft(peerId)
      if (!peers.size) h.onState('connecting')
    })
    room.onError((e) => {
      if (e.code === 'relay-failed') h.onState(peers.size ? 'online' : 'error', 'Can’t reach the connection service. Scores are safe on this phone.')
      else if (e.code === 'peer-connect-failed') h.onState(peers.size ? 'online' : 'error', 'Found another phone but this network blocks a direct link. Try the same Wi-Fi.')
    })
    action.onMessage((data, { peerId }) => {
      try {
        h.onMessage(peerId, JSON.parse(data))
      } catch {
        // Not one of ours.
      }
    })
    return {
      send: (data, to) => {
        if (!peers.size) return
        void Promise.resolve(action.send(JSON.stringify(data), to ? { target: to } : undefined)).catch(() => undefined)
      },
      close: () => void Promise.resolve(room.leave()).catch(() => undefined),
    }
  },
}
