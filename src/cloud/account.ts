import { CLOUD, NS } from '../config/site'
import { isEventConfig } from '../engine'
import { backUpEvents } from '../store/backup'
import { db, deleteEvent, type Dirty, type EventRecord, type RosterPlayer, type SavedSeason } from '../store/db'
import { accountView, getLibrary, loadLibrary, saveAccount, saveSettings, watchChanges } from '../store/library'
import { forgetOpenEvent, isOpen } from '../store/live'
import { deriveKeys, fromB64, toB64, viewerCode } from '../sync/codes'
import { isSeason } from '../sync/guard'
import { publishSeasons } from './season'
import type { CloudConfig, Item, ItemKind, PlayerResult, Profile, SyncReply, SyncRequest } from './types'

const PAGE = 200

export class SignedOut extends Error {}

export async function api<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  let res: Response
  try {
    res = await fetch(new URL(`/api/${path}`, location.origin), { method, credentials: 'same-origin', ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) })
  } catch {
    throw new Error('No connection. Try again when you have signal.')
  }
  if (res.status === 401) throw new SignedOut('You’ve been signed out. Sign in again.')
  if (res.status === 404) throw new Error('Nothing here. Check the link with whoever sent it.')
  if (res.status === 429) throw new Error('Too many tries. Wait a minute, then try again.')
  if (!res.ok) throw new Error('The server couldn’t do that. Try again.')
  return (await res.json()) as T
}

let config: Promise<CloudConfig> | null = null
export const cloudConfig = () => (config ??= api<CloudConfig>('config').catch((e: unknown) => { config = null; throw e }))

// ---- queueing changes
const key = (d: Pick<Dirty, 'kind' | 'id'>) => `${d.kind}:${d.id}`
let timer: ReturnType<typeof setTimeout> | undefined
/** Lets sync wait for change notes still being written. */
let noting: Promise<unknown> = Promise.resolve()

function mark(items: Dirty[]): void {
  noting = noting.then(async () => {
    const tx = (await db()).transaction('dirty', 'readwrite')
    for (const d of items) void tx.store.put(d, key(d))
    await tx.done
  }).catch(() => undefined)
}
function changed(kind: ItemKind, id: string, deleted: boolean): void {
  if (!getLibrary().account) return
  mark([{ kind, id, at: Date.now(), ...(deleted ? { deleted } : {}) }])
  clearTimeout(timer)
  timer = setTimeout(() => void syncAccount().catch(() => undefined), 2500)
}

const everything = (): Dirty[] => {
  const lib = getLibrary()
  const at = Date.now()
  const of = (kind: ItemKind, list: { id: string }[]) => list.map(({ id }) => ({ kind, id, at }))
  return [...of('event', lib.events.filter((e) => e.live && e.pub && e.name)), ...of('player', lib.roster), ...of('format', lib.formats), ...of('season', lib.seasons), ...of('claim', lib.claims)]
}

// ---- syncing
const STORES = { event: 'events', player: 'roster', format: 'formats', season: 'seasons', claim: 'claims' } as const
let syncing: Promise<void> | null = null
let again = false

/** Swaps changes with the account. Safe to call at any time; calls made during a sync run once more after it. */
export function syncAccount(): Promise<void> {
  if (!CLOUD || !getLibrary().account) return Promise.resolve()
  if (syncing) { again = true; return syncing }
  syncing = swap().catch(async (e: unknown) => {
    const { account } = getLibrary()
    if (e instanceof SignedOut && account) await saveAccount({ ...account, expired: true })
    throw e
  }).finally(() => {
    syncing = null
    if (again) { again = false; void syncAccount().catch(() => undefined) }
  })
  return syncing
}

async function swap(): Promise<void> {
  await noting
  const d = await db()
  for (;;) {
    const { account } = getLibrary()
    if (!account) return
    const all = await d.getAll('dirty')
    const batch = all.slice(0, PAGE)
    const items = await Promise.all(batch.map(async ({ kind, id, at, deleted }): Promise<Item> => {
      const data = deleted ? undefined : await d.get(STORES[kind], id)
      return data === undefined ? { kind, id, at, deleted: true } : { kind, id, at, data: kind === 'event' ? accountView(data as EventRecord) : data }
    }))
    const reply = await api<SyncReply>('sync', { since: account.rev, items } satisfies SyncRequest)
    // Someone may have signed out while this was in the air.
    if (getLibrary().account?.id !== account.id) return
    const tx = d.transaction('dirty', 'readwrite')
    for (const b of batch) if ((await tx.store.get(key(b)))?.at === b.at) void tx.store.delete(key(b))
    await tx.done
    if (reply.items.length) await apply(reply.items)
    await saveAccount({ ...account, rev: reply.rev, expired: false })
    if (all.length <= PAGE) break
  }
  void backUpEvents().catch(() => undefined)
}

const obj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null
const text = (x: unknown, max = 200): x is string => typeof x === 'string' && x.length > 0 && x.length <= max

async function apply(items: Item[]): Promise<void> {
  const d = await db()
  for (const { kind, id, at, deleted, data } of items) {
    if (!(kind in STORES)) continue
    const mine = await d.get('dirty', key({ kind, id }))
    if (mine && mine.at > at) continue
    if (deleted) {
      if (kind !== 'event') await d.delete(STORES[kind], id)
      else {
        // Never drop scores the server hasn't got, or an event on screen.
        const r = await d.get('events', id)
        if (r && !isOpen(id) && (r.cloud ?? 0) >= (r.total ?? 1)) await deleteEvent(id)
      }
      continue
    }
    if (!obj(data) || data.id !== id) continue
    if (kind === 'event') {
      const e = data as Partial<EventRecord>
      if (!text(e.pub, 60) || viewerCode(fromB64(e.pub)) !== id) continue
      const code = text(e.scorerCode, 12) && toB64((await deriveKeys(e.scorerCode)).pub) === e.pub ? e.scorerCode : undefined
      const old = await d.get('events', id)
      const base: EventRecord = old ?? { id, pub: e.pub, name: '', date: '', kind: 'casual', format: '', finalized: false, live: true, updatedAt: at, writers: [], delivered: {}, total: 0, cloud: 0 }
      const scorerCode = old?.scorerCode ?? code
      await d.put('events', {
        ...base, pub: e.pub, live: true, needsLog: true, name: text(e.name) ? e.name : base.name, date: text(e.date, 40) ? e.date : base.date, format: text(e.format) ? e.format : base.format, finalized: !!e.finalized,
        kind: e.kind === 'league' || e.kind === 'tournament' ? e.kind : 'casual', ...(scorerCode ? { scorerCode } : {}), ...(text(e.seasonId) ? { seasonId: e.seasonId } : {}),
      })
    } else if (kind === 'player' && text(data.name) && Number.isFinite(data.handicap)) await d.put('roster', data as unknown as RosterPlayer)
    else if (kind === 'claim' && text(data.name)) await d.put('claims', { id, name: data.name })
    else if (kind === 'format' && isEventConfig(data)) await d.put('formats', data)
    else if (kind === 'season' && isSeason(data)) {
      const next = data as unknown as SavedSeason
      const old = await d.get('seasons', id)
      // A phone that only watched an event can save the season without its key. Put the key back.
      const lost = old?.secret && !next.secret ? { secret: old.secret, ...(old.link ? { link: old.link } : {}), ...(old.removed ? { removed: old.removed } : {}) } : null
      await d.put('seasons', { ...next, ...lost })
      if (lost) mark([{ kind, id, at: Date.now() }])
    }
  }
  await loadLibrary()
}

// ---- signing in and out
const STARTED = `${NS}:signing-in`

export function signIn(provider: string, link = false): void {
  try { localStorage.setItem(STARTED, String(Date.now())) } catch { /* only used to notice a sign-in finished elsewhere */ }
  location.href = `/api/auth/start/${provider}${link ? '?link=1' : ''}`
}

/** Asks the server who this is. On a new sign-in, everything already on this phone joins the account. */
export async function refreshAccount(): Promise<Profile | null> {
  const { profile } = await api<{ profile: Profile | null }>('me')
  try { localStorage.removeItem(STARTED) } catch { /* as above */ }
  const { account, settings } = getLibrary()
  if (!profile) {
    if (account && !account.expired) await saveAccount({ ...account, expired: true })
    return null
  }
  const known = account?.id === profile.id
  await saveAccount({ ...profile, rev: known ? account.rev : 0 })
  if (!known) mark(everything())
  if (!settings.scorerName) await saveSettings({ scorerName: profile.name.slice(0, 40) })
  await syncAccount()
  return profile
}

export async function signOut(wipe: boolean): Promise<void> {
  if (wipe) {
    // Make sure nothing exists only here before clearing it.
    await syncAccount()
    await backUpEvents()
    if (getLibrary().events.some((e) => (e.cloud ?? 0) < (e.total ?? 0) && !!e.pub)) throw new Error('Some scores are only on this phone. Connect and let them send, or sign out and keep them.')
  }
  await api('logout', {}).catch((e: unknown) => { if (!(e instanceof SignedOut)) throw e })
  await forget(wipe)
}
export async function deleteAccount(): Promise<void> {
  await api('me', undefined, 'DELETE')
  await forget(false)
}
async function forget(wipe: boolean): Promise<void> {
  // An open event would save itself back.
  if (wipe) forgetOpenEvent()
  await saveAccount(null)
  const d = await db()
  await d.clear('dirty')
  if (wipe) await Promise.all((['events', 'log', 'roster', 'formats', 'seasons', 'claims'] as const).map((s) => d.clear(s)))
  await loadLibrary()
}

export const myResults = async (ids: string[]): Promise<PlayerResult[]> => (ids.length ? (await api<{ results: PlayerResult[] }>('players/results', { ids })).results : [])

/** Background upkeep: at launch, when signal returns, and when the app comes back to the front. */
export function startAccount(): void {
  if (!CLOUD) return
  let soon: ReturnType<typeof setTimeout> | undefined
  watchChanges((kind, id, deleted) => {
    changed(kind, id, deleted)
    if (kind !== 'season' && kind !== 'event') return
    clearTimeout(soon)
    soon = setTimeout(() => void publishSeasons().catch(() => undefined), 1000)
  })
  const tick = () => {
    if (document.visibilityState !== 'visible' || !navigator.onLine) return
    let waiting = false
    try { waiting = Date.now() - Number(localStorage.getItem(STARTED) ?? 0) < 600_000 } catch { /* storage blocked */ }
    // On iPhone, sign-in can finish in a sheet over the app, so look again on return.
    if (waiting) void refreshAccount().catch(() => undefined)
    else if (getLibrary().account) void syncAccount().catch(() => undefined)
    void backUpEvents().catch(() => undefined)
    void publishSeasons().catch(() => undefined)
  }
  tick()
  window.addEventListener('online', tick)
  document.addEventListener('visibilitychange', tick)
}
