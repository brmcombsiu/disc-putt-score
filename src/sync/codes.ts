import { ed25519 } from '@noble/curves/ed25519.js'
import { sha256 } from '@noble/hashes/sha2.js'

/**
 * Two codes per event. The scorer code is the secret: it derives a signing key. The viewer code
 * is a fingerprint of the public key, so it names the room but cannot be turned into a scorer code.
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const LENGTH = 12 // 60 bits

export interface Keys { secret: Uint8Array; pub: Uint8Array }

export function toBase32(bytes: Uint8Array, length: number): string {
  let bits = 0
  let acc = 0
  let out = ''
  for (const b of bytes) {
    acc = (acc << 8) | b
    bits += 8
    while (bits >= 5 && out.length < length) {
      bits -= 5
      out += ALPHABET[(acc >>> bits) & 31]
    }
    acc &= (1 << bits) - 1
  }
  return out
}

export const randomId = (length = 12) => toBase32(crypto.getRandomValues(new Uint8Array(Math.ceil((length * 5) / 8))), length)
export const newScorerCode = () => randomId(LENGTH)
export const viewerCode = (pub: Uint8Array) => toBase32(sha256(pub), LENGTH)

export async function deriveKeys(scorerCode: string): Promise<Keys> {
  // Stretched so guessing scorer codes offline stays expensive.
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(scorerCode), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode('disc-putt-score/scorer/v1'), iterations: 100_000 }, base, 256)
  const secret = new Uint8Array(bits)
  return { secret, pub: ed25519.getPublicKey(secret) }
}

export const formatCode = (role: 'S' | 'V', code: string) => `${role}-${code.match(/.{1,4}/g)?.join('-') ?? code}`

/** Accepts typed codes in any case, with or without dashes, and forgives O/0 and I/L/1. */
export function parseCode(input: string): { role: 'S' | 'V'; code: string } | null {
  const s = input.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const role = s[0]
  const code = s.slice(1).replace(/O/g, '0').replace(/[IL]/g, '1')
  if ((role !== 'S' && role !== 'V') || code.length !== LENGTH || [...code].some((c) => !ALPHABET.includes(c))) return null
  return { role, code }
}

export const toB64 = (b: Uint8Array) => {
  let s = ''
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export const fromB64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
