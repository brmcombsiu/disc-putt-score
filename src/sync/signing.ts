import { ed25519 } from '@noble/curves/ed25519.js'
import { compareEvents, type LogEvent } from '../engine'
import { fromB64, toB64, type Keys } from './codes'

/** JSON with sorted keys and no undefined values, so every device signs identical bytes. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x ?? null)).join(',')}]`
  if (v && typeof v === 'object')
    return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`
  return JSON.stringify(v)
}

const bytes = (e: LogEvent): Uint8Array<ArrayBuffer> => {
  const { id, eventId, writer, seq, lamport, at, by, body, key } = e
  return new TextEncoder().encode(canonical({ id, eventId, writer, seq, lamport, at, by, body, key }))
}

export const signText = (s: string, keys: Keys) => toB64(ed25519.sign(new TextEncoder().encode(s), keys.secret))
export const signEvent = (e: LogEvent, keys: Keys): LogEvent => ({ ...e, sig: toB64(ed25519.sign(bytes(e), keys.secret)) })

const nativeKeys = new Map<string, Promise<CryptoKey | null>>()

export async function verifyEvent(e: LogEvent, pub: Uint8Array): Promise<boolean> {
  if (typeof e.sig !== 'string') return false
  try {
    const sig = fromB64(e.sig)
    const id = toB64(pub)
    // Native Ed25519 is much faster; older phones fall back to JavaScript.
    let native = nativeKeys.get(id)
    if (!native) {
      if (nativeKeys.size > 200) nativeKeys.clear()
      nativeKeys.set(id, (native = crypto.subtle.importKey('raw', new Uint8Array(pub), 'Ed25519', false, ['verify']).catch(() => null)))
    }
    const key = await native
    if (key) return await crypto.subtle.verify('Ed25519', key, sig, bytes(e))
    return ed25519.verify(sig, bytes(e), pub)
  } catch {
    return false
  }
}

/** What a player's own phone may sign. Whether it may for a given card is decided when the log is replayed. */
const PLAYER_MAY = new Set(['attempt', 'adjust', 'void'])
/** Phones ever let in, including any shut out since. */
export const grantedIn = (events: Iterable<LogEvent>): string[] => [...events].flatMap((e) => (e.body.t === 'grant' && !e.key ? [e.body.pub] : []))
/** Phones that may score now. */
export function allowedNow(grants: readonly LogEvent[]): Set<string> {
  const out = new Set<string>()
  for (const { body: b } of [...grants].sort(compareEvents)) if (b.t === 'grant') { if (b.off) out.delete(b.pub); else out.add(b.pub) }
  return out
}

/**
 * Which entries are properly signed: by the event's key, or by a player's phone that the event's key
 * has let in. An entry that arrives before its permission is refused, and is sent again later.
 */
export async function checkEntries(list: readonly LogEvent[], pub: Uint8Array, granted: Iterable<string>): Promise<boolean[]> {
  const ok = await Promise.all(list.map((e) => (e.key ? false : verifyEvent(e, pub))))
  const may = new Set([...granted, ...grantedIn(list.filter((_, i) => ok[i]))])
  return Promise.all(list.map((e, i) => (e.key ? may.has(e.key) && PLAYER_MAY.has(e.body.t) && verifyEvent(e, fromB64(e.key)) : !!ok[i])))
}

/** A new signing key for this phone, for one event. */
export const newPhoneKey = (): string => toB64(crypto.getRandomValues(new Uint8Array(32)))
export function phoneKeys(secret: string): Keys {
  const bytes = fromB64(secret)
  return { secret: bytes, pub: ed25519.getPublicKey(bytes) }
}
