import { DurableObject } from 'cloudflare:workers'
import { ed25519 } from '@noble/curves/ed25519.js'
import { seasonText, type SeasonChange, type SeasonNight, type SeasonPageData } from '../src/cloud/types'
import type { SeasonConfig } from '../src/engine'
import { fromB64, viewerCode } from '../src/sync/codes'
import { isSeason } from '../src/sync/guard'
import { room, type Env } from './env'

const MAX_NIGHTS = 104
const MAX_REMOVED = 1000
const FRESH_MS = 10_000
const CLOCK_MS = 600_000
const isCodes = (x: unknown): x is string[] => Array.isArray(x) && x.length <= 200 && x.every((c) => typeof c === 'string' && /^[0-9A-HJKMNP-TV-Z]{12}$/.test(c))

/**
 * One season's public page: its settings and which nights belong to it. Results are read from the
 * nights themselves, so a correction there shows here too.
 */
export class SeasonBook extends DurableObject<Env> {
  private get kv() { return this.ctx.storage.kv }
  private cache: { at: number; page: Promise<SeasonPageData | null> } | null = null

  /** The code is a fingerprint of the season's key, so nobody else can change the page. */
  change(code: string, x: unknown): boolean {
    const { pub, sig, change } = (x ?? {}) as { pub?: unknown; sig?: unknown; change?: Partial<SeasonChange> }
    if (typeof pub !== 'string' || typeof sig !== 'string' || !change || typeof change.at !== 'number') return false
    const { at, season, add, remove, gone } = change
    if (Math.abs(Date.now() - at) > CLOCK_MS || !isSeason(season) || !isCodes(add) || !isCodes(remove)) return false
    try {
      if (viewerCode(fromB64(pub)) !== code || !ed25519.verify(fromB64(sig), new TextEncoder().encode(seasonText(code, change as SeasonChange)), fromB64(pub))) return false
    } catch {
      return false
    }
    // Deleted for good: a late update from another phone can't bring it back.
    if (this.kv.get('gone')) return !!gone
    this.cache = null
    if (gone) {
      this.kv.put('gone', true)
      this.kv.delete('removed')
      this.kv.delete('season')
      this.kv.delete('nights')
      return true
    }
    // Two of the organizer's phones can report in any order; the newest settings stay.
    if (at >= (this.kv.get<number>('at') ?? 0)) {
      this.kv.put('at', at)
      this.kv.put('season', season as SeasonConfig)
    }
    // Removals are remembered, since another phone may still send a night this one took out.
    const removed = [...new Set([...(this.kv.get<string[]>('removed') ?? []), ...remove])].slice(-MAX_REMOVED)
    this.kv.put('removed', removed)
    const nights = new Set([...(this.kv.get<string[]>('nights') ?? []), ...add])
    for (const id of removed) nights.delete(id)
    this.kv.put('nights', [...nights].slice(-MAX_NIGHTS))
    return true
  }

  title(): string | null {
    return this.kv.get<SeasonConfig>('season')?.name ?? null
  }

  /** Shared for a few seconds, because a whole league opens it at once. */
  page(): Promise<SeasonPageData | null> {
    if (!this.cache || Date.now() - this.cache.at > FRESH_MS) {
      const page = this.read()
      this.cache = { at: Date.now(), page }
      page.catch(() => { this.cache = null })
    }
    return this.cache.page
  }
  private async read(): Promise<SeasonPageData | null> {
    const season = this.kv.get<SeasonConfig>('season')
    if (!season) return null
    const nights = await Promise.all((this.kv.get<string[]>('nights') ?? []).map((id) => room(this.env, id).night() as Promise<SeasonNight | null>))
    return { season, nights: nights.filter((n) => n !== null).sort((a, b) => a.date.localeCompare(b.date)) }
  }
}
