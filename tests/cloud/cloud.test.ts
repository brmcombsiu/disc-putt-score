import { createECDH, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as ece from 'http_ece'
import { googleCode, startCloud } from '../../e2e/cloud.mjs'
import { eraseText, seasonText, type Item, type PlayerResult, type SeasonChange, type SeasonPageData, type SyncReply } from '../../src/cloud/types'
import type { EventBody, EventMeta, Outcome } from '../../src/engine'
import { findPreset } from '../../src/presets'
import { backUpEvents, needsBackup } from '../../src/store/backup'
import { db, deleteEvent } from '../../src/store/db'
import { getLibrary, loadLibrary } from '../../src/store/library'
import { LiveEvent } from '../../src/store/live'
import { cloudAdapter } from '../../src/sync/cloud'
import { deriveKeys, newScorerCode, toB64, viewerCode } from '../../src/sync/codes'
import { phoneKeys, signEvent, signText } from '../../src/sync/signing'
import { player } from '../helpers'

let cloud: Awaited<ReturnType<typeof startCloud>>
beforeAll(async () => { cloud = await startCloud() }, 60_000)
afterAll(() => cloud.mf.dispose())
beforeEach(() => { cloud.pushes.length = 0; cloud.state.pushStatus = 201 })

const ladder = (() => { const c = findPreset('ladder'); if (!c) throw new Error('no ladder'); return c })()
const race = (() => { const c = findPreset('race'); if (!c) throw new Error('no race'); return c })()
const meta: EventMeta = { name: 'Tuesday', date: '2026-12-01', kind: 'league' }
const setup = (...ids: string[]): EventBody[] => [...ids.map((x): EventBody => ({ t: 'player', player: player(x) })), { t: 'card', card: { id: 'c1', label: 'Card 1', sideIds: ids, startUnit: 0 } }]
const until = (f: () => unknown, timeout = 4000) => vi.waitFor(async () => { if (!(await f())) throw new Error('not yet') }, { timeout, interval: 20 })
const post = (path: string, body: unknown, headers: Record<string, string> = {}, method = 'POST') => fetch(`${cloud.url}/api/${path}`, { method, body: JSON.stringify(body), headers: { origin: cloud.url, ...headers } })
const connect = (l: LiveEvent) => l.connect({ tabs: false, remote: cloudAdapter(cloud.url) })
const uid = () => `p${newScorerCode()}`
const putt = (l: LiveEvent, outcome: Outcome = 'make') => { const next = l.getSnapshot().projection?.results.get('c1')?.next; if (!next) throw new Error('nobody up'); l.recordPutt('c1', next, outcome) }
const made = (l: LiveEvent) => l.getSnapshot().projection?.folded.attempts.size ?? 0

/** A phone that shares nothing with the scorer's: raw socket, no local storage. */
async function phone(code: string, headers?: Record<string, string>) {
  const res = await cloud.mf.dispatchFetch(`${cloud.url}/api/room/${code}`, { headers: { upgrade: 'websocket', ...headers } })
  const ws = res.webSocket
  if (!ws) return { status: res.status, all: [] as Record<string, unknown>[], send: () => undefined, close: () => undefined, closed: () => 0 }
  const all: Record<string, unknown>[] = []
  let code_ = 0
  ws.accept()
  ws.addEventListener('message', (e) => { all.push(JSON.parse(String(e.data)) as Record<string, unknown>) })
  ws.addEventListener('close', (e) => { code_ = e.code })
  return { status: res.status, all, send: (m: unknown) => ws.send(typeof m === 'string' ? m : JSON.stringify(m)), close: () => ws.close(), closed: () => code_ }
}
const hello = { t: 'hello', vv: {}, pub: '', name: 'Vi', role: 'viewer' }
const entries = (all: Record<string, unknown>[]) => all.flatMap((m) => (m.t === 'events' ? (m.events as unknown[]) : []))

async function scored(...ids: string[]) {
  const l = await LiveEvent.create(meta, ladder, { live: true })
  l.append(setup(...ids))
  await connect(l)
  return { l, code: l.getSnapshot().record.id }
}

describe('live sync through the server', () => {
  it('saves scores, then serves them after every scorer has left', async () => {
    const { l, code } = await scored('a', 'b')
    putt(l)
    expect(await l.whenBackedUp(5000)).toBe(true)
    expect(l.getSnapshot().pending).toBe(0)
    l.disconnect()
    const v = await phone(code)
    v.send(hello)
    await until(() => v.all.some((m) => m.t === 'synced'))
    expect(entries(v.all)).toHaveLength(5)
    expect(v.all[0]).toMatchObject({ t: 'hello', pub: l.getSnapshot().record.pub })
    v.close()
  })
  it('keeps requests to play until the scorer adds them', async () => {
    const { l, code } = await scored('a', 'b')
    expect(await l.whenBackedUp(5000)).toBe(true)
    l.disconnect()
    const v = await phone(code)
    v.send({ ...hello, ask: { id: 'pmarcus', name: ' Marcus ' } })
    v.send({ ...hello, ask: { id: 'pzed', name: 'Zed' } })
    v.send({ ...hello, ask: { id: '<b>', name: 'Bad' } })
    await until(() => v.all.some((m) => m.t === 'room'))
    v.close()
    await connect(l)
    await until(() => l.getSnapshot().asks.length === 2)
    expect(l.getSnapshot().asks).toEqual([{ id: 'pmarcus', name: 'Marcus' }, { id: 'pzed', name: 'Zed' }])
    l.ignoreAsks(['pzed'])
    // Matched by name too, for people already on the scorer's roster.
    l.append([{ t: 'player', player: { ...player('old'), name: 'marcus' } }])
    expect(l.getSnapshot().asks).toEqual([])
    await until(() => l.getSnapshot().sync?.asks?.length === 1)
    l.disconnect()
  })
  it('passes new putts to everyone watching and says who is here', async () => {
    const { l, code } = await scored('a', 'b')
    const v = await phone(code)
    v.send(hello)
    await until(() => entries(v.all).length === 4)
    putt(l)
    await until(() => entries(v.all).length === 5)
    await until(() => l.getSnapshot().sync?.watching === 1)
    expect(l.getSnapshot().sync?.peers).toEqual([])
    v.close()
    await until(() => l.getSnapshot().sync?.watching === 0)
    l.disconnect()
  })
  it('catches up after scoring with no signal', async () => {
    const { l } = await scored('a', 'b')
    await l.whenBackedUp(5000)
    l.disconnect()
    putt(l); putt(l); putt(l)
    expect(l.getSnapshot().pending).toBe(3)
    await connect(l)
    expect(await l.whenBackedUp(5000)).toBe(true)
    expect(l.getSnapshot().pending).toBe(0)
    l.disconnect()
  })
  it('sends and fetches events that are not open', async () => {
    const { l, code } = await scored('a', 'b')
    await l.whenBackedUp(5000)
    l.disconnect()
    putt(l)
    await l.settled()
    await loadLibrary()
    const rec = () => getLibrary().events.find((e) => e.id === code)
    expect(rec() && needsBackup(rec() as never)).toBe(true)
    await backUpEvents(() => cloudAdapter(cloud.url), true)
    expect(rec() && needsBackup(rec() as never)).toBe(false)
    // A new phone that only has the account's note about the event.
    const { scorerCode, pub } = l.getSnapshot().record
    await deleteEvent(code)
    await (await db()).put('events', { id: code, pub, ...(scorerCode ? { scorerCode } : {}), name: 'Tuesday', date: '', kind: 'league', format: '', finalized: false, live: true, updatedAt: 1, writers: [], delivered: {}, total: 0, cloud: 0, needsLog: true })
    await loadLibrary()
    await backUpEvents(() => cloudAdapter(cloud.url), true)
    const back = await LiveEvent.open(rec() as never)
    expect(made(back)).toBe(1)
    expect(back.getSnapshot().canScore).toBe(true)
    expect(rec()?.needsLog).toBeUndefined()
  })
  it('keeps out strangers, forgeries and junk', async () => {
    const { l, code } = await scored('a', 'b')
    await l.whenBackedUp(5000)
    const { pub } = l.getSnapshot().record
    const wrong = await deriveKeys(newScorerCode())
    const forged = signEvent({ id: 'x-1', eventId: code, writer: 'x', seq: 1, lamport: 99, at: 1, by: 'Mal', body: { t: 'finalized' } }, wrong)
    const v = await phone(code)
    v.send({ ...hello, pub })
    v.send({ t: 'events', events: [forged, { ...forged, sig: undefined }, null, 5, { body: {} }] })
    await until(() => v.all.some((m) => m.t === 'ack'))
    expect((v.all.find((m) => m.t === 'ack')?.vv as object)).not.toHaveProperty('x')
    v.send('not json')
    await until(() => v.closed() === 4400)
    // A key that doesn't match the code can't claim an empty room.
    const empty = viewerCode((await deriveKeys(newScorerCode())).pub)
    const s = await phone(empty)
    s.send({ ...hello, pub: toB64(wrong.pub) })
    await until(() => s.all.some((m) => m.t === 'synced'))
    expect(s.all[0]).toMatchObject({ pub: '' })
    expect((await phone(empty, { origin: 'https://evil.example' })).status).toBe(403)
    l.disconnect()
  })
  it('lets only the scorer delete the online copy, for good', async () => {
    const { l, code } = await scored('a', 'b')
    await l.whenBackedUp(5000)
    const { scorerCode = '', pub } = l.getSnapshot().record
    const at = Date.now()
    const by = async (c: string, t = at) => (await post(`room/${code}/erase`, { at: t, sig: signText(eraseText(code, t), await deriveKeys(c)) })).status
    expect(await by(newScorerCode())).toBe(403)
    expect(await by(scorerCode, at - 3_600_000)).toBe(403)
    expect(await by(scorerCode)).toBe(200)
    await until(() => l.getSnapshot().sync?.state === 'error')
    const v = await phone(code)
    await until(() => v.closed() === 4410)
    expect(pub).toBeTruthy()
    l.disconnect()
  })
  it('names the event in link previews, safely', async () => {
    const l = await LiveEvent.create({ ...meta, name: '<script>alert(1)</script>' }, ladder, { live: true })
    l.append(setup('a', 'b'))
    await connect(l)
    putt(l)
    await l.whenBackedUp(5000)
    const html = await (await fetch(`${cloud.url}/l/${l.getSnapshot().record.id}`)).text()
    expect(html).toContain('Live: 1. a 1')
    expect(html).toContain(`/#/live/${l.getSnapshot().record.id}`)
    expect(html).not.toContain('<script>alert')
    expect(await (await fetch(`${cloud.url}/l/nope"><b>`)).text()).toContain('location.replace("/")')
    l.disconnect()
  })
})

describe('notifications and player results', () => {
  const subscriber = () => {
    const ecdh = createECDH('prime256v1')
    const auth = randomBytes(16)
    const target = { endpoint: `https://fcm.googleapis.com/fcm/send/${newScorerCode()}`, p256dh: ecdh.generateKeys().toString('base64url'), auth: auth.toString('base64url') }
    // Decrypted by an independent library, as a browser would.
    const read = () => cloud.pushes.filter((p) => p.url === target.endpoint).map((p) => JSON.parse((ece.decrypt(p.body, { version: 'aes128gcm', privateKey: ecdh, authSecret: target.auth }) as Buffer).toString()) as { title: string; body: string; path: string })
    return { target, read }
  }
  it('says when a match is ready, when you’re up after a wait, and the final result', async () => {
    const [a, b] = [uid(), uid()]
    const me = subscriber()
    const fan = subscriber()
    expect((await post('push', { target: me.target, players: [b], on: true })).status).toBe(200)
    let clock = Date.now() - 400_000
    const l = await LiveEvent.create(meta, race, { live: true, now: () => clock })
    l.append(setup(a, b))
    await connect(l)
    await l.whenBackedUp(5000)
    await post('push', { target: fan.target, players: [], event: l.getSnapshot().record.id, on: true })
    clock = Date.now()
    await until(() => me.read().length === 1)
    expect(me.read()[0]).toMatchObject({ title: 'Your match is ready', body: `Card 1 against ${a}. Tuesday.` })
    expect(cloud.pushes[0]?.headers).toMatchObject({ 'content-encoding': 'aes128gcm', ttl: '1800' })
    expect(cloud.pushes[0]?.headers.authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/)
    // Quick turns after that stay silent.
    for (let i = 0; i < 6; i++) putt(l)
    await l.whenBackedUp(5000)
    await new Promise((r) => setTimeout(r, 1900))
    expect(me.read()).toHaveLength(1)
    l.append([{ t: 'finalized' }])
    await until(() => me.read().length === 2 && fan.read().length === 1)
    expect(me.read()[1]?.title).toBe('Tuesday: results are final')
    expect(me.read()[1]?.body).toMatch(/^You finished /)
    l.disconnect()
  }, 20_000)
  it('says you’re up only after a real wait', async () => {
    const [a, b] = [uid(), uid()]
    const me = subscriber()
    let clock = Date.now() - 300_000
    const l = await LiveEvent.create(meta, ladder, { live: true, now: () => clock })
    l.append(setup(a, b))
    await connect(l)
    for (let i = 0; i < 11; i++) putt(l)
    await l.whenBackedUp(4000)
    await post('push', { target: me.target, players: [a], event: l.getSnapshot().record.id, on: true })
    await new Promise((r) => setTimeout(r, 1800))
    clock = Date.now()
    for (let i = 0; i < 4; i++) putt(l)
    await until(() => me.read().length === 1)
    expect(me.read()[0]).toMatchObject({ title: 'You’re up', body: 'Station 2, 20 ft. Tuesday.' })
    l.disconnect()
  }, 15_000)
  it('stays quiet about old scores and forgets phones that unsubscribed', async () => {
    const [a, b] = [uid(), uid()]
    const me = subscriber()
    await post('push', { target: me.target, players: [a], on: true })
    const old = await LiveEvent.create(meta, ladder, { live: true, now: () => Date.now() - 7_200_000 })
    old.append(setup(a, b))
    await connect(old)
    await old.whenBackedUp(5000)
    await new Promise((r) => setTimeout(r, 2000))
    expect(cloud.pushes).toHaveLength(0)
    old.disconnect()
    cloud.state.pushStatus = 410
    for (let i = 0; i < 2; i++) {
      const { l } = await scored(a, b)
      await l.whenBackedUp(5000)
      await new Promise((r) => setTimeout(r, 2000))
      l.disconnect()
    }
    expect(cloud.pushes).toHaveLength(1)
  }, 20_000)
  it('only sends to real push services', async () => {
    const t = subscriber().target
    for (const endpoint of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://127.0.0.1/x'])
      expect((await post('push', { target: { ...t, endpoint }, players: ['a'], on: true })).status).toBe(400)
  })
  it('gives players their results once final, and takes them back on reopening', async () => {
    const [a, b] = [uid(), uid()]
    const { l, code } = await scored(a, b)
    for (let i = 0; i < 5; i++) putt(l)
    for (let i = 0; i < 5; i++) putt(l, 'miss')
    const get = async () => ((await (await post('players/results', { ids: [a] })).json()) as { results: PlayerResult[] }).results
    expect(await get()).toEqual([])
    l.append([{ t: 'finalized' }])
    await until(async () => (await get()).length === 1)
    expect((await get())[0]).toMatchObject({ eventId: code, playerId: a, place: 1, of: 2, stats: { makes: 5, thrown: 5, byDistance: { 15: { makes: 5, thrown: 5 } } } })
    l.append([{ t: 'reopened', reason: '' }])
    await until(async () => (await get()).length === 0)
    l.disconnect()
  }, 15_000)
})

describe('accounts', () => {
  const jar = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? ''
  async function begin(cookie = '', link = false) {
    const res = await fetch(`${cloud.url}/api/auth/start/google${link ? '?link=1' : ''}`, { redirect: 'manual', headers: { cookie } })
    return { to: res.headers.get('location') ?? '', pending: jar(res, '__Host-dps-signin') }
  }
  const finish = (to: string, pending: string, sub: string, cookie = '', state = new URL(to).searchParams.get('state')) =>
    fetch(`${cloud.url}/api/auth/callback/google?state=${state}&code=${googleCode({ sub, name: `Pat ${sub}`, email: `${sub}@example.com` }, to)}`, { redirect: 'manual', headers: { cookie: `${pending}; ${cookie}` } })
  async function signIn(sub: string) {
    const { to, pending } = await begin()
    const res = await finish(to, pending, sub)
    expect(res.headers.get('location')).toBe(`${cloud.url}/#/account?ok=1`)
    return jar(res, '__Host-dps')
  }
  const sync = async (cookie: string, since: number, items: Item[]) => (await (await post('sync', { since, items }, { cookie })).json()) as SyncReply
  const me = async (cookie: string) => ((await (await fetch(`${cloud.url}/api/me`, { headers: { cookie } })).json()) as { profile: { id: string; name: string } | null }).profile

  it('signs in with Google and shares a library between phones', async () => {
    expect(await (await fetch(`${cloud.url}/api/config`)).json()).toMatchObject({ providers: [{ id: 'google', name: 'Google' }] })
    const one = await signIn('111')
    const two = await signIn('111')
    expect(one).not.toBe(two)
    expect((await me(one))?.name).toBe('Pat 111')
    expect((await me(one))?.id).toBe((await me(two))?.id)
    const item: Item = { kind: 'player', id: 'p1', at: 1000, data: { id: 'p1', name: 'Ana', handicap: 0 } }
    const { rev } = await sync(one, 0, [item])
    expect(await sync(two, 0, [])).toEqual({ rev, items: [item] })
    expect(await sync(two, rev, [])).toEqual({ rev, items: [] })
    // Newest change wins, whichever order they arrive in.
    await sync(two, rev, [{ ...item, at: 3000, data: { id: 'p1', name: 'Anna', handicap: 0 } }])
    await sync(one, rev, [{ ...item, at: 2000, deleted: true }])
    expect((await sync(one, 0, [])).items).toMatchObject([{ at: 3000, data: { name: 'Anna' } }])
    // And someone else sees none of it.
    expect((await sync(await signIn('222'), 0, [])).items).toEqual([])
  })
  it('refuses sign-ins that didn’t start in this browser', async () => {
    const { to, pending } = await begin()
    const { to: other } = await begin()
    for (const res of [await finish(to, '', '333'), await finish(to, pending, '333', '', 'wrong'), await finish(other, pending, '333')]) {
      expect(res.headers.get('location')).toContain('error=session')
      expect(jar(res, '__Host-dps')).toBe('')
    }
  })
  it('never puts a secret pasted into the client ID box in an address', async () => {
    const mixed = await startCloud({ bindings: { GOOGLE_CLIENT_ID: 'GOCSPX-oops' } })
    try {
      expect(await (await fetch(`${mixed.url}/api/config`)).json()).toMatchObject({ providers: [] })
      const res = await fetch(`${mixed.url}/api/auth/start/google`, { redirect: 'manual' })
      expect(res.headers.get('location')).toBe(`${mixed.url}/#/account?error=unavailable`)
    } finally { await mixed.mf.dispose() }
  })
  it('says when the client secret is wrong, or the code is stale', async () => {
    const where = async () => {
      const { to, pending } = await begin()
      const state = new URL(to).searchParams.get('state')
      const stale = googleCode({ sub: '1', name: '', email: '' }, to.replace(/code_challenge=[^&]+/, 'code_challenge=x'))
      const res = await fetch(`${cloud.url}/api/auth/callback/google?state=${state}&code=${stale}`, { redirect: 'manual', headers: { cookie: pending } })
      return res.headers.get('location')
    }
    expect(await where()).toContain('error=expired')
    cloud.state.secret = 'something-else'
    try { expect(await where()).toContain('error=secret') } finally { cloud.state.secret = 'test-secret' }
  })
  it('rejects guesses, other sites and signed-out phones', async () => {
    const c = await signIn('444')
    expect((await post('sync', { since: 0, items: [] }, { cookie: `${c}x` })).status).toBe(401)
    expect((await post('sync', { since: 0, items: [] }, { cookie: c, origin: 'https://evil.example' })).status).toBe(403)
    await post('logout', {}, { cookie: c })
    expect(await me(c)).toBeNull()
    expect((await post('sync', { since: 0, items: [] }, { cookie: c })).status).toBe(401)
  })
  it('won’t move a sign-in that belongs to someone else', async () => {
    await signIn('555')
    const mine = await signIn('666')
    const { to, pending } = await begin(mine, true)
    expect((await finish(to, pending, '555', mine)).headers.get('location')).toContain('error=taken')
    const { to: t2, pending: p2 } = await begin(mine, true)
    expect(jar(await finish(t2, p2, '777', mine), '__Host-dps').split('.')[0]).toBe(mine.split('.')[0])
  })
  it('erases an account completely', async () => {
    const c = await signIn('888')
    const before = (await me(c))?.id
    await sync(c, 0, [{ kind: 'player', id: 'p', at: 1, data: { id: 'p' } }])
    expect((await post('me', {}, { cookie: c }, 'DELETE')).status).toBe(200)
    expect(await me(c)).toBeNull()
    const again = await signIn('888')
    expect((await me(again))?.id).not.toBe(before)
    expect((await sync(again, 0, [])).items).toEqual([])
  })
})

describe('players scoring their own card', () => {
  const ownPhone = async (code: string, id: string) => {
    // Shares this test's storage, so it gets its own record without the scorer's key.
    const record = { id: code, pub: '', name: '', date: '', kind: 'casual' as const, format: '', finalized: false, live: true, updatedAt: 0, writers: [], delivered: {} }
    const l = await LiveEvent.open(record)
    l.askToPlay({ id, name: id })
    await connect(l)
    return l
  }
  it('works from their phone once the scorer allows it, and stops when it’s turned off', async () => {
    const { l, code } = await scored('a', 'b')
    l.append([{ t: 'player', player: player('c') }, { t: 'card', card: { id: 'c2', label: 'Card 2', sideIds: ['c'], startUnit: 0 } }])
    await l.whenBackedUp(5000)
    const a = await ownPhone(code, 'a')
    await until(() => l.getSnapshot().scoreAsks.length === 1)
    expect(l.getSnapshot().asks).toEqual([])
    expect(() => putt(a)).toThrow(/only watch/)
    const [ask] = l.getSnapshot().scoreAsks
    if (!ask) throw new Error('no ask')
    l.append([{ t: 'grant', pub: ask.pub, playerId: ask.playerId }])
    await until(() => a.getSnapshot().me === 'a')
    expect([...a.getSnapshot().myCards]).toEqual(['c1'])
    putt(a)
    await until(() => made(l) === 1)
    expect(l.getSnapshot().scoreAsks).toEqual([])
    // The server refuses anything else this key signs.
    a.append([{ t: 'finalized' }])
    a.append([{ t: 'attempt', cardId: 'c2', playerId: 'c', round: 0, unitId: 's1', attempt: 0, outcome: 'make' }])
    putt(a)
    await until(() => made(l) === 2)
    expect(l.getSnapshot().projection?.folded.finalized).toBe(false)
    expect(l.getSnapshot().projection?.folded.attempts.size).toBe(2)
    l.append([{ t: 'grant', pub: ask.pub, playerId: 'a', off: true }])
    await until(() => a.getSnapshot().me === null)
    expect(() => putt(a)).toThrow(/only watch/)
    // Even with a hacked app that backdates its entries and sends its old permission along.
    const { phoneKey } = a.getSnapshot().record
    const permission = l.getSnapshot().events.find((e) => e.body.t === 'grant')
    if (!phoneKey || !permission) throw new Error('nothing to forge with')
    const forged = signEvent({ id: 'hack-1', eventId: code, writer: 'hack', seq: 1, lamport: permission.lamport + 1, at: 0, by: 'a', key: ask.pub, body: { t: 'attempt', cardId: 'c1', playerId: 'a', round: 0, unitId: 's1', attempt: 4, outcome: 'make' } }, phoneKeys(phoneKey))
    const raw = await phone(code)
    raw.send({ ...hello, pub: l.getSnapshot().record.pub })
    raw.send({ t: 'events', events: [permission, forged] })
    raw.send(hello)
    await until(() => raw.all.filter((m) => m.t === 'synced').length === 2)
    expect(JSON.stringify(raw.all)).not.toContain('hack-1')
    expect(made(l)).toBe(2)
    raw.close()
    a.disconnect(); l.disconnect()
  })
})

describe('a season’s public page', () => {
  const season = { id: 'season1', name: 'Winter', points: [10, 6], participation: 1, bestOf: 0 }
  const setSeason = async (secret: string, change: Partial<SeasonChange>, as = secret) => {
    const keys = await deriveKeys(as)
    const code = viewerCode((await deriveKeys(secret)).pub)
    const c: SeasonChange = { at: Date.now(), season, add: [], remove: [], ...change }
    return { code, status: (await post(`season/${code}`, { pub: toB64(keys.pub), change: c, sig: signText(seasonText(code, c), keys) })).status }
  }
  const read = async (code: string) => { const r = await fetch(`${cloud.url}/api/season/${code}`); return r.status === 200 ? ((await r.json()) as SeasonPageData) : null }
  it('shows final nights to anyone, and only the organizer can change it', async () => {
    const { l, code: night } = await scored('a', 'b')
    putt(l)
    await l.whenBackedUp(5000)
    const secret = newScorerCode()
    const { code, status } = await setSeason(secret, { add: [night] })
    expect(status).toBe(200)
    expect(await read(code)).toMatchObject({ season: { name: 'Winter' }, nights: [] })
    l.append([{ t: 'finalized' }])
    await l.whenBackedUp(5000)
    l.disconnect()
    // Someone else's key, an old change and a broken one are all refused.
    expect((await setSeason(secret, { season: { ...season, name: 'Hacked' } }, newScorerCode())).status).toBe(403)
    expect((await setSeason(secret, { at: Date.now() - 3_600_000 })).status).toBe(403)
    expect((await setSeason(secret, { add: ['<b>'] })).status).toBe(403)
    await setSeason(secret, { season: { ...season, name: 'Winter league' } })
    const page = await read(code)
    expect(page?.season.name).toBe('Winter league')
    expect(page?.nights).toHaveLength(1)
    expect(page?.nights[0]).toMatchObject({ eventId: night, date: meta.date })
    expect(page?.nights[0]?.rows[0]).toMatchObject({ name: 'a', place: 1, started: true, players: [{ id: 'a', name: 'a' }] })
    expect(JSON.stringify(page)).not.toContain(secret)
    expect(await (await fetch(`${cloud.url}/s/${code}`)).text()).toContain('<title>Winter league</title>')
    await setSeason(secret, { remove: [night] })
    expect((await read(code))?.nights).toEqual([])
    // Another phone's update, signed before it heard about the removal, arrives late.
    expect((await setSeason(secret, { at: Date.now() - 5000, add: [night] })).status).toBe(200)
    expect((await read(code))?.nights).toEqual([])
    await setSeason(secret, { gone: true })
    expect(await read(code)).toBeNull()
    expect((await setSeason(secret, { add: [night] })).status).toBe(403)
    expect(await read(code)).toBeNull()
  })
})
