import { ed25519 } from '@noble/curves/ed25519.js'
import type { LogEvent } from '../engine'
import { fromB64, toB64, type Keys } from './codes'

/** JSON with sorted keys and no undefined values, so every device signs identical bytes. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x ?? null)).join(',')}]`
  if (v && typeof v === 'object')
    return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`
  return JSON.stringify(v)
}

const bytes = (e: LogEvent): Uint8Array<ArrayBuffer> => {
  const { id, eventId, writer, seq, lamport, at, by, body } = e
  return new TextEncoder().encode(canonical({ id, eventId, writer, seq, lamport, at, by, body }))
}

export const signText = (s: string, keys: Keys) => toB64(ed25519.sign(new TextEncoder().encode(s), keys.secret))
export const signEvent = (e: LogEvent, keys: Keys): LogEvent => ({ ...e, sig: toB64(ed25519.sign(bytes(e), keys.secret)) })

let nativeKey: { pub: string; key: Promise<CryptoKey | null> } | null = null

export async function verifyEvent(e: LogEvent, pub: Uint8Array): Promise<boolean> {
  if (typeof e.sig !== 'string') return false
  try {
    const sig = fromB64(e.sig)
    const id = toB64(pub)
    // Native Ed25519 is much faster; older phones fall back to JavaScript.
    if (nativeKey?.pub !== id) nativeKey = { pub: id, key: crypto.subtle.importKey('raw', new Uint8Array(pub), 'Ed25519', false, ['verify']).catch(() => null) }
    const key = await nativeKey.key
    if (key) return await crypto.subtle.verify('Ed25519', key, sig, bytes(e))
    return ed25519.verify(sig, bytes(e), pub)
  } catch {
    return false
  }
}
