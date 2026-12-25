import { DurableObject } from 'cloudflare:workers'
import { ITEM_KINDS, type Item, type Profile, type SyncReply } from '../src/cloud/types'
import { randomId, toB64 } from '../src/sync/codes'
import type { Env } from './env'
import { newVapid, type Vapid } from './push'

const MAX_ITEMS = 5000
const MAX_DATA = 60_000
const MAX_SESSIONS = 20

export const hash = async (s: string) => toB64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))

/** One per person: who they are, where they're signed in, and their league library. */
export class Account extends DurableObject<Env> {
  private get kv() { return this.ctx.storage.kv }
  private get sql() { return this.ctx.storage.sql }
  private stored = () => this.kv.get<Profile & { keys: string[] }>('profile')
  private allowed = (session: string) => !!this.stored() && (this.kv.get<Record<string, number>>('sessions') ?? {})[session] !== undefined

  /** Called after a provider has vouched for them. `session` is a hash; the token itself is never stored. */
  signIn(id: string, key: string, name: string, email: string, session: string): void {
    const old = this.stored()
    const provider = key.split(':')[0] ?? ''
    this.kv.put('profile', { id, name: old?.name || name, email: old?.email || email, providers: [...new Set([...(old?.providers ?? []), provider])], keys: [...new Set([...(old?.keys ?? []), key])] })
    this.sql.exec('CREATE TABLE IF NOT EXISTS items (kind TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, rev INTEGER NOT NULL, deleted INTEGER NOT NULL, data TEXT, PRIMARY KEY (kind, id)) WITHOUT ROWID')
    const sessions = Object.entries({ ...this.kv.get<Record<string, number>>('sessions'), [session]: Date.now() }).sort((a, b) => b[1] - a[1]).slice(0, MAX_SESSIONS)
    this.kv.put('sessions', Object.fromEntries(sessions))
  }
  profile(session: string): Profile | null {
    const p = this.stored()
    return p && this.allowed(session) ? { id: p.id, name: p.name, email: p.email, providers: p.providers } : null
  }
  rename(session: string, name: string): boolean {
    const p = this.stored()
    if (!p || !this.allowed(session)) return false
    this.kv.put('profile', { ...p, name })
    return true
  }
  signOut(session: string): void {
    const { [session]: _gone, ...rest } = this.kv.get<Record<string, number>>('sessions') ?? {}
    if (_gone !== undefined) this.kv.put('sessions', rest)
  }

  /** Saves what changed on this phone, then returns what changed anywhere else since it last asked. */
  sync(session: string, since: number, items: unknown[]): SyncReply | null {
    if (!this.allowed(session)) return null
    let rev = this.kv.get<number>('rev') ?? 0
    const started = rev
    let count = -1
    const now = Date.now()
    const mine = new Set<string>()
    for (const x of items) {
      const { kind, id, at, deleted, data } = (x ?? {}) as Partial<Item>
      if (!kind || !ITEM_KINDS.includes(kind) || typeof id !== 'string' || !id || id.length > 80 || !Number.isFinite(at)) continue
      const json = deleted ? null : JSON.stringify(data ?? null)
      if (json && json.length > MAX_DATA) continue
      const old = this.sql.exec<{ at: number }>('SELECT at FROM items WHERE kind = ? AND id = ?', kind, id).toArray()[0]
      // A phone with a fast clock can't win forever.
      const when = Math.min(Math.floor(at as number), now)
      if (old && old.at > when) continue
      if (!old) {
        if (count < 0) count = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM items').one().n
        if (++count > MAX_ITEMS) break
      }
      this.sql.exec('INSERT OR REPLACE INTO items (kind, id, at, rev, deleted, data) VALUES (?, ?, ?, ?, ?, ?)', kind, id, when, ++rev, deleted ? 1 : 0, json)
      mine.add(`${kind}:${id}`)
    }
    if (rev !== started) this.kv.put('rev', rev)
    const out: Item[] = since >= rev ? [] : this.sql.exec<{ kind: string; id: string; at: number; deleted: number; data: string | null }>('SELECT kind, id, at, deleted, data FROM items WHERE rev > ? ORDER BY rev', since).toArray()
      .filter((r) => !mine.has(`${r.kind}:${r.id}`))
      .map((r) => ({ kind: r.kind as Item['kind'], id: r.id, at: r.at, ...(r.deleted ? { deleted: true } : { data: JSON.parse(r.data ?? 'null') as unknown }) }))
    return { rev, items: out }
  }

  /** Returns the sign-in keys that pointed here so the directory can forget them. */
  async erase(session: string): Promise<string[] | null> {
    if (!this.allowed(session)) return null
    const keys = this.stored()?.keys ?? []
    await this.ctx.storage.deleteAll()
    return keys
  }
}

/** One for the whole site: which account each sign-in belongs to, and the push signing key. */
export class Directory extends DurableObject<Env> {
  private get kv() { return this.ctx.storage.kv }
  private making: Promise<Vapid> | null = null

  /** Finds or makes the account for a sign-in. With `link`, adds it to that account, or returns null if another has it. */
  account(key: string, link: string | null): string | null {
    const known = this.kv.get<string>(`id:${key}`)
    if (known) return link && link !== known ? null : known
    const id = link ?? `u${randomId(20)}`
    this.kv.put(`id:${key}`, id)
    return id
  }
  forget(keys: string[]): void {
    for (const k of keys) this.kv.delete(`id:${k}`)
  }
  async vapid(): Promise<Vapid> {
    const saved = this.kv.get<Vapid>('vapid')
    if (saved) return saved
    return (this.making ??= newVapid().then((v) => { this.kv.put('vapid', v); return v }))
  }
}
