import { fromB64, toB64 } from '../src/sync/codes'
import type { Env } from './env'

/** Why a sign-in failed, in the words the You page understands. */
export class SignInError extends Error {
  constructor(readonly code: 'session' | 'secret' | 'address' | 'expired', detail: string) { super(detail) }
}
const REASONS: Record<string, SignInError['code']> = { invalid_client: 'secret', unauthorized_client: 'secret', redirect_uri_mismatch: 'address', invalid_grant: 'expired' }

export interface Person { sub: string; name: string; email: string }
interface Tokens { access_token?: string; id_token?: string }
interface Provider {
  name: string
  authorize: string
  token: string
  scope: string
  /** Turns the provider's reply into a person, or throws. */
  person(t: Tokens, clientId: string, nonce: string): Promise<Person> | Person
}

const str = (x: unknown) => (typeof x === 'string' ? x.slice(0, 200) : '')

/** The ID token comes straight from the provider over TLS, so OpenID Connect allows skipping its signature; the claims are still checked. */
function claims(t: Tokens, clientId: string, nonce: string, issuer: (iss: string) => boolean): Person {
  const c = JSON.parse(new TextDecoder().decode(fromB64(t.id_token?.split('.')[1] ?? ''))) as Record<string, unknown>
  if (!issuer(str(c.iss)) || c.aud !== clientId || c.nonce !== nonce || Number(c.exp) * 1000 < Date.now() || !str(c.sub)) throw new Error('claims')
  return { sub: str(c.sub), name: str(c.name), email: str(c.email) }
}
async function me(url: string, t: Tokens): Promise<Record<string, unknown>> {
  const r = await fetch(url, { headers: { authorization: `Bearer ${t.access_token ?? ''}` } })
  if (!r.ok) throw new Error(`profile ${r.status}`)
  return (await r.json()) as Record<string, unknown>
}

const PROVIDERS: Record<string, Provider> = {
  google: {
    name: 'Google', authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scope: 'openid email profile',
    person: (t, id, nonce) => claims(t, id, nonce, (iss) => iss === 'https://accounts.google.com' || iss === 'accounts.google.com'),
  },
  microsoft: {
    name: 'Microsoft', authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', scope: 'openid email profile',
    person: (t, id, nonce) => claims(t, id, nonce, (iss) => /^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]{36}\/v2\.0$/.test(iss)),
  },
  discord: {
    name: 'Discord', authorize: 'https://discord.com/oauth2/authorize', token: 'https://discord.com/api/oauth2/token', scope: 'identify email',
    person: async (t) => { const u = await me('https://discord.com/api/users/@me', t); if (!str(u.id)) throw new Error('profile'); return { sub: str(u.id), name: str(u.global_name) || str(u.username), email: str(u.email) } },
  },
  facebook: {
    name: 'Facebook', authorize: 'https://www.facebook.com/dialog/oauth', token: 'https://graph.facebook.com/oauth/access_token', scope: 'public_profile email',
    person: async (t) => { const u = await me('https://graph.facebook.com/me?fields=id,name,email', t); if (!str(u.id)) throw new Error('profile'); return { sub: str(u.id), name: str(u.name), email: str(u.email) } },
  },
}

const keysFor = (env: Env, id: string) => {
  const e = env as unknown as Record<string, string | undefined>
  const clientId = e[`${id.toUpperCase()}_CLIENT_ID`]?.trim()
  const secret = e[`${id.toUpperCase()}_CLIENT_SECRET`]?.trim()
  // The client ID goes in a public address, so never send a secret pasted there by mistake.
  if (id === 'google' && !clientId?.endsWith('.apps.googleusercontent.com')) return null
  return clientId && secret && clientId !== secret ? { clientId, secret } : null
}
/** A provider appears in the app as soon as both of its settings exist. */
export const enabledProviders = (env: Env) => Object.entries(PROVIDERS).filter(([id]) => keysFor(env, id)).map(([id, p]) => ({ id, name: p.name }))

interface Pending { provider: string; state: string; verifier: string; nonce: string; link: boolean }
const COOKIE = '__Host-dps-signin'
const token = () => toB64(crypto.getRandomValues(new Uint8Array(32)))
export const cookie = (request: Request, name: string) => request.headers.get('cookie')?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? ''
export const clearPending = `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`

export async function begin(env: Env, origin: string, provider: string, link: boolean): Promise<Response | null> {
  const p = PROVIDERS[provider]
  const keys = keysFor(env, provider)
  if (!p || !keys) return null
  const pending: Pending = { provider, state: token(), verifier: token(), nonce: token(), link }
  const challenge = toB64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pending.verifier))))
  const url = new URL(p.authorize)
  url.search = new URLSearchParams({ client_id: keys.clientId, redirect_uri: `${origin}/api/auth/callback/${provider}`, response_type: 'code', scope: p.scope, state: pending.state, nonce: pending.nonce, code_challenge: challenge, code_challenge_method: 'S256', ...(provider === 'google' || provider === 'microsoft' ? { prompt: 'select_account' } : {}) }).toString()
  return new Response(null, { status: 302, headers: { location: url.href, 'cache-control': 'no-store', 'set-cookie': `${COOKIE}=${toB64(new TextEncoder().encode(JSON.stringify(pending)))}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600` } })
}

/** Checks the return trip belongs to this browser, then asks the provider who signed in. */
export async function complete(env: Env, request: Request, provider: string): Promise<{ person: Person; link: boolean } | 'cancelled'> {
  const url = new URL(request.url)
  const p = PROVIDERS[provider]
  const keys = keysFor(env, provider)
  const kept = cookie(request, COOKIE)
  if (!kept) throw new SignInError('session', 'no cookie')
  const saved = JSON.parse(new TextDecoder().decode(fromB64(kept))) as Pending
  if (!p || !keys || saved.provider !== provider || !saved.state || url.searchParams.get('state') !== saved.state) throw new SignInError('session', 'state')
  if (url.searchParams.get('error')) return 'cancelled'
  const res = await fetch(p.token, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: url.searchParams.get('code') ?? '', redirect_uri: `${url.origin}/api/auth/callback/${provider}`, client_id: keys.clientId, client_secret: keys.secret, code_verifier: saved.verifier }).toString(),
  })
  if (!res.ok) {
    const why = str(((await res.json().catch(() => null)) as { error?: unknown } | null)?.error)
    const code = REASONS[why]
    throw code ? new SignInError(code, why) : new Error(`token ${res.status} ${why}`)
  }
  return { person: await p.person((await res.json()) as Tokens, keys.clientId, saved.nonce), link: saved.link }
}
