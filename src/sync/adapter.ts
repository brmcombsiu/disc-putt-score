/**
 * Transport boundary. The protocol above it only needs "send this to that peer", so a hosted
 * backend (Supabase, Firebase, a WebSocket relay) can be added by implementing SyncAdapter.
 */
export type ConnectionState = 'off' | 'connecting' | 'online' | 'error'

export interface RoomInfo {
  /** The viewer code: names the room and keys the introduction traffic. */
  room: string
  turn?: { urls: string; username?: string; credential?: string }
  relays?: string[]
}

export interface SyncHandlers {
  onPeer(peerId: string): void
  onPeerLeft(peerId: string): void
  onMessage(peerId: string, data: unknown): void
  onState(state: ConnectionState, detail?: string): void
}

export interface SyncConnection {
  /** Without `to`, goes to every connected peer. */
  send(data: unknown, to?: string): void
  close(): void
}

export interface SyncAdapter {
  readonly kind: string
  /** False when the other end is this same device, so its receipt isn't a backup. */
  readonly remote: boolean
  connect(room: RoomInfo, handlers: SyncHandlers): Promise<SyncConnection>
}

/** Used when live sync is off. Everything still works; nothing leaves the phone. */
export const offlineAdapter: SyncAdapter = {
  kind: 'offline',
  remote: false,
  connect: async (_room, h) => {
    h.onState('off')
    return { send: () => undefined, close: () => undefined }
  },
}
