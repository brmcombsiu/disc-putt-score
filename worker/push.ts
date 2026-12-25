import type { Notice, PushTarget } from '../src/cloud/types'
import { fromB64, toB64 } from '../src/sync/codes'

/** Web Push from scratch: VAPID (RFC 8292) and message encryption (RFC 8291), on WebCrypto. */
export interface Vapid { publicKey: string; jwk: JsonWebKey }

const text = (s: string) => new TextEncoder().encode(s)
const join = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const EC = { name: 'ECDH', namedCurve: 'P-256' } as const

export async function newVapid(): Promise<Vapid> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const raw = (await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer
  return { publicKey: toB64(new Uint8Array(raw)), jwk: (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey }
}

/** Only real push services, so the server can't be pointed at arbitrary addresses. */
const HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.apple\.com$/]
export function isTarget(t: unknown): t is PushTarget {
  if (typeof t !== 'object' || t === null) return false
  const { endpoint, p256dh, auth } = t as Partial<PushTarget>
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || typeof p256dh !== 'string' || typeof auth !== 'string') return false
  try {
    const u = new URL(endpoint)
    return u.protocol === 'https:' && !u.port && HOSTS.some((h) => h.test(u.hostname)) && fromB64(p256dh).length === 65 && fromB64(auth).length === 16
  } catch {
    return false
  }
}

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, length: number) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8))
}

export async function encrypt(target: PushTarget, body: string): Promise<Uint8Array<ArrayBuffer>> {
  const theirs = fromB64(target.p256dh)
  const pair = (await crypto.subtle.generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair
  const ours = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)
  const peer = await crypto.subtle.importKey('raw', theirs, EC, false, [])
  // The Workers types call this field `$public`; the runtime and the standard use `public`.
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peer } as unknown as SubtleCryptoDeriveKeyAlgorithm, pair.privateKey, 256))
  const ikm = await hkdf(fromB64(target.auth), shared, join(text('WebPush: info\0'), theirs, ours), 32)
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const cek = await hkdf(salt, ikm, text('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, text('Content-Encoding: nonce\0'), 12)
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, join(text(body), new Uint8Array([2]))))
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, sealed)
}

/** Returns false when the phone has unsubscribed, so the caller can forget it. */
export async function sendPush(target: PushTarget, notice: Notice, vapid: Vapid, origin: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('jwk', vapid.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
    const part = (o: object) => toB64(text(JSON.stringify(o)))
    const head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(target.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43_200, sub: origin })}`
    const sig = toB64(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text(head))))
    const res = await fetch(target.endpoint, {
      method: 'POST',
      headers: { authorization: `vapid t=${head}.${sig}, k=${vapid.publicKey}`, 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '1800', urgency: 'high' },
      body: await encrypt(target, JSON.stringify(notice)),
    })
    await res.body?.cancel()
    if (!res.ok) console.warn('push', res.status, new URL(target.endpoint).hostname)
    return res.status !== 404 && res.status !== 410
  } catch (e) {
    console.warn('push', e instanceof Error ? e.message : e)
    return true
  }
}
