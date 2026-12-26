import { CLOUD } from '../config/site'
import type { SeasonStandingsData } from '../store/season'
import type { SavedSeason } from '../store/db'
import { db } from '../store/db'
import { getLibrary, publicSeason, saveSeason } from '../store/library'
import { deriveKeys, newScorerCode, toB64, viewerCode } from '../sync/codes'
import { canonical, signText } from '../sync/signing'
import { api } from './account'
import { seasonText, type SeasonChange, type SeasonPageData } from './types'

/** A new season gets its own key. The page's code is a fingerprint of it, as with events. */
export async function newSeasonKey(): Promise<Pick<SavedSeason, 'secret' | 'link'>> {
  const secret = newScorerCode()
  return { secret, link: viewerCode((await deriveKeys(secret)).pub) }
}

async function send(s: SavedSeason, over: Partial<SeasonChange> = {}): Promise<void> {
  if (!s.secret || !s.link) return
  const keys = await deriveKeys(s.secret)
  const remove = s.removed ?? []
  const add = getLibrary().events.filter((e) => e.seasonId === s.id && e.live && e.pub && !remove.includes(e.id)).map((e) => e.id).slice(0, 200)
  const change: SeasonChange = { at: Date.now(), season: publicSeason(s), add, remove, ...over }
  await api(`season/${s.link}`, { pub: toB64(keys.pub), change, sig: signText(seasonText(s.link, change), keys) })
}

const sentKey = (id: string) => `season-sent:${id}`
let running: Promise<void> | null = null
let again = false

/** Tells the server about nights and settings it hasn't heard of. Only the organizer's phones can. */
export function publishSeasons(): Promise<void> {
  if (!CLOUD || navigator.onLine === false) return Promise.resolve()
  if (running) { again = true; return running }
  running = (async () => {
    for (const s of getLibrary().seasons.filter((x) => x.secret && x.link)) {
      const state = canonical([publicSeason(s), s.removed ?? [], getLibrary().events.filter((e) => e.seasonId === s.id && e.live).map((e) => e.id).sort()])
      const d = await db()
      if ((await d.get('kv', sentKey(s.id))) === state) continue
      await send(s)
      await d.put('kv', state, sentKey(s.id))
    }
  })().finally(() => {
    running = null
    if (again) { again = false; void publishSeasons().catch(() => undefined) }
  })
  return running
}

/** Makes sure the season has a public page and that it's up to date, then returns its code. */
export async function shareSeason(s: SavedSeason): Promise<string> {
  const ready: SavedSeason = s.secret && s.link ? s : { ...s, ...(await newSeasonKey()) }
  if (ready !== s) await saveSeason(ready)
  await send(ready)
  return ready.link ?? ''
}
export const eraseSeason = (s: SavedSeason): Promise<void> => send(s, { gone: true, add: [], remove: [] })

export async function fetchSeason(code: string): Promise<SeasonStandingsData> {
  const { season, nights } = await api<SeasonPageData>(`season/${code}`)
  const names = new Map(nights.flatMap((n) => n.rows.flatMap((r) => r.players.map((p) => [p.id, p.name] as const))))
  return {
    season, names, stats: new Map(),
    weeks: nights.map((n) => {
      const divisions = new Map(n.rows.map((r) => [r.id, r.division]))
      return {
        eventId: n.eventId, name: n.name, date: n.date, divisionOf: (id: string) => divisions.get(id) ?? '',
        sides: new Map(n.rows.map((r) => [r.id, { id: r.id, playerIds: r.players.map((p) => p.id) }])),
        standings: n.rows.map((r) => ({ sideId: r.id, name: r.name, place: r.place, tied: r.tied, score: 0, display: r.display, thru: 0, started: r.started, complete: true, withdrawn: r.withdrawn })),
      }
    }),
  }
}
