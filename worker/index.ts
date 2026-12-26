import type { FollowRequest, PlayerResult } from '../src/cloud/types'
import { randomId, toB64 } from '../src/sync/codes'
import { hash } from './account'
import { account, directory, player, room, seasonBook, type Env } from './env'
import { begin, clearPending, complete, cookie, enabledProviders, SignInError } from './oauth'
import { isTarget } from './push'

export { Account, Directory } from './account'
export { PlayerIndex } from './player'
export { EventRoom } from './room'
export { SeasonBook } from './season'

const CODE = /^[0-9A-HJKMNP-TV-Z]{12}$/
const SESSION = '__Host-dps'
const YEAR = 34_560_000 // 400 days, the most browsers allow
const json = (x: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } })
const setSession = (v: string, age: number) => `${SESSION}=${v}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`
const strings = (x: unknown, max: number): string[] => (Array.isArray(x) ? [...new Set(x.filter((s): s is string => typeof s === 'string' && s.length > 0 && s.length <= 80))].slice(0, max) : [])

async function who(request: Request, env: Env) {
  const [id, secret] = cookie(request, SESSION).split('.')
  if (!id || !secret || !/^u[0-9A-Z]{20}$/.test(id)) return null
  return { id, session: await hash(secret), stub: account(env, id) }
}
async function body(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text()
  if (text.length > 3_000_000) return null
  try {
    const x = JSON.parse(text) as unknown
    return typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : null
  } catch {
    return null
  }
}

async function api(request: Request, env: Env, url: URL): Promise<Response> {
  const [, , a = '', b = '', c = ''] = url.pathname.split('/')
  const { method } = request
  // Changes must come from our own pages.
  if (method !== 'GET' && request.headers.get('origin') !== url.origin) return json({ error: 'origin' }, 403)
  if (env.LIMIT && !(await env.LIMIT.limit({ key: request.headers.get('cf-connecting-ip') ?? '' })).success) return json({ error: 'busy' }, 429)

  if (a === 'room' && CODE.test(b)) {
    if (!c && request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      // Other sites' pages may not use visitors' browsers to connect.
      const from = request.headers.get('origin')
      return from && from !== url.origin ? json({ error: 'origin' }, 403) : room(env, b).fetch(request)
    }
    if (c === 'erase' && method === 'POST') {
      const x = await body(request)
      return (await room(env, b).erase(Number(x?.at), String(x?.sig ?? ''))) ? json({ ok: true }) : json({ error: 'refused' }, 403)
    }
  }
  if (a === 'season' && CODE.test(b) && !c) {
    if (method === 'GET') {
      const page = await seasonBook(env, b).page()
      return page ? json(page) : json({ error: 'not found' }, 404)
    }
    if (method === 'POST') return (await seasonBook(env, b).change(b, await body(request))) ? json({ ok: true }) : json({ error: 'refused' }, 403)
  }
  if (a === 'config' && method === 'GET') return json({ providers: enabledProviders(env), vapid: (await directory(env).vapid()).publicKey })

  if (a === 'players' && b === 'results' && method === 'POST') {
    const lists = await Promise.all(strings((await body(request))?.ids, 20).map((id) => player(env, id).results() as Promise<PlayerResult[]>))
    return json({ results: lists.flat() })
  }
  if (a === 'push' && method === 'POST') {
    const x = (await body(request)) as Partial<FollowRequest> | null
    if (!x || !isTarget(x.target)) return json({ error: 'subscription' }, 400)
    const { endpoint, p256dh, auth } = x.target
    const target = { endpoint, p256dh, auth }
    const ids = strings(x.players, 20)
    await Promise.all(ids.map((id) => player(env, id).follow(target, !!x.on)))
    if (typeof x.event === 'string' && CODE.test(x.event)) {
      if (x.on && ids.length) await room(env, x.event).watch(ids)
      else await room(env, x.event).follow(target, !!x.on)
    }
    return json({ ok: true })
  }

  if (a === 'auth' && method === 'GET') {
    const back = (query: string, cookies: string[] = []) => {
      const h = new Headers({ location: `${url.origin}/#/account?${query}`, 'cache-control': 'no-store' })
      for (const x of [clearPending, ...cookies]) h.append('set-cookie', x)
      return new Response(null, { status: 302, headers: h })
    }
    if (b === 'start') return (await begin(env, url.origin, c, url.searchParams.has('link'))) ?? back('error=unavailable')
    if (b === 'callback') {
      try {
        const done = await complete(env, request, c)
        if (done === 'cancelled') return back('error=cancelled')
        const me = done.link ? await who(request, env) : null
        const linkTo = me && (await me.stub.profile(me.session)) ? me.id : null
        const key = `${c}:${done.person.sub}`
        const id = await directory(env).account(key, linkTo)
        if (!id) return back('error=taken')
        const secret = toB64(crypto.getRandomValues(new Uint8Array(32)))
        await account(env, id).signIn(id, key, done.person.name || 'Player', done.person.email, await hash(secret))
        if (me) await me.stub.signOut(me.session)
        return back('ok=1', [setSession(`${id}.${secret}`, YEAR)])
      } catch (e) {
        console.warn('sign-in', c, e instanceof Error ? e.message : e)
        return back(`error=${e instanceof SignInError ? e.code : 'failed'}`)
      }
    }
  }

  const me = await who(request, env)
  if (a === 'me' && method === 'GET') return json({ profile: me ? await me.stub.profile(me.session) : null })
  if (!me) return json({ error: 'signed out' }, 401)
  if (a === 'me' && method === 'POST') {
    const name = String((await body(request))?.name ?? '').trim().slice(0, 40)
    return name && (await me.stub.rename(me.session, name)) ? json({ ok: true }) : json({ error: 'refused' }, 400)
  }
  if (a === 'me' && method === 'DELETE') {
    const keys = await me.stub.erase(me.session)
    if (!keys) return json({ error: 'signed out' }, 401)
    await directory(env).forget(keys)
    return json({ ok: true }, 200, { 'set-cookie': setSession('', 0) })
  }
  if (a === 'sync' && method === 'POST') {
    const x = await body(request)
    const reply = await me.stub.sync(me.session, Number(x?.since) || 0, Array.isArray(x?.items) ? x.items.slice(0, 500) : [])
    return reply ? json(reply) : json({ error: 'signed out' }, 401)
  }
  if (a === 'logout' && method === 'POST') {
    await me.stub.signOut(me.session)
    return json({ ok: true }, 200, { 'set-cookie': setSession('', 0) })
  }
  return json({ error: 'not found' }, 404)
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)

/** Short share link: shows the event's name and leaders in group chats, then opens the live board. */
async function preview(env: Env, url: URL, code: string, season = false): Promise<Response> {
  const known = CODE.test(code)
  const s = !known ? null : season ? { name: await seasonBook(env, code).title(), text: 'Season standings.' } : await room(env, code).summary()
  const title = esc(s?.name || 'Disc Putt Score')
  const text = esc(s?.text ?? 'Live scores for disc golf putting leagues.')
  const to = known ? `/#/${season ? 'standings' : 'live'}/${code}` : '/'
  const nonce = randomId(16)
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><meta name="description" content="${text}"><meta property="og:title" content="${title}"><meta property="og:description" content="${text}"><meta property="og:image" content="${url.origin}/icon-512.png"><meta name="robots" content="noindex"><script nonce="${nonce}">location.replace(${JSON.stringify(to)})</script></head><body><p><a href="${to}">Open ${title}</a></p></body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'`, 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' } },
  )
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url)
    try {
      if (url.pathname.startsWith('/api/')) return await api(request, env, url)
      if (url.pathname.startsWith('/s/')) return await preview(env, url, url.pathname.slice(3), true)
      if (url.pathname.startsWith('/l/')) return await preview(env, url, url.pathname.slice(3))
    } catch (e) {
      console.error(url.pathname.split('/').slice(0, 3).join('/'), e instanceof Error ? e.message : e)
      return json({ error: 'server' }, 500)
    }
    const res = await env.ASSETS.fetch(request)
    // Files are served before this runs, so what's left is unknown. Send page addresses into the app.
    return res.status === 404 && request.method === 'GET' && url.pathname !== '/' && !url.pathname.includes('.') ? Response.redirect(`${url.origin}/#${url.pathname}${url.search}`, 302) : res
  },
} satisfies ExportedHandler<Env>
