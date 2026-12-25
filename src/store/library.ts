import { useSyncExternalStore } from 'react'
import type { ItemKind } from '../cloud/types'
import { NS } from '../config/site'
import type { EventConfig, SeasonConfig } from '../engine'
import { db, deleteEvent, DEFAULT_SETTINGS, type AccountState, type Claim, type EventRecord, type RosterPlayer, type Settings } from './db'

/** Everything on this phone except the logs themselves. */
export interface Library {
  ready: boolean
  error: string
  events: EventRecord[]
  roster: RosterPlayer[]
  formats: EventConfig[]
  seasons: SeasonConfig[]
  settings: Settings
  /** Players this person has said are them. */
  claims: Claim[]
  account: AccountState | null
}

let state: Library = { ready: false, error: '', events: [], roster: [], formats: [], seasons: [], settings: DEFAULT_SETTINGS, claims: [], account: null }
const subs = new Set<() => void>()
const set = (patch: Partial<Library>) => {
  state = { ...state, ...patch }
  subs.forEach((f) => f())
}
export const getLibrary = () => state
export const useLibrary = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, getLibrary)

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(`${NS}:library`)
channel?.addEventListener('message', () => void loadLibrary())
const announce = () => channel?.postMessage('changed')

export async function loadLibrary(): Promise<void> {
  try {
    const d = await db()
    const [events, roster, formats, seasons, settings, claims, account] = await Promise.all([d.getAll('events'), d.getAll('roster'), d.getAll('formats'), d.getAll('seasons'), d.get('kv', 'settings'), d.getAll('claims'), d.get('kv', 'account')])
    set({
      ready: true, error: '', events: events.sort((a, b) => b.updatedAt - a.updatedAt), roster: roster.sort((a, b) => a.name.localeCompare(b.name)), formats, seasons,
      settings: { ...DEFAULT_SETTINGS, ...(settings as Partial<Settings> | undefined) }, claims, account: (account as AccountState | undefined) ?? null,
    })
  } catch (e) {
    set({ ready: true, error: `This browser is blocking storage, so scores can’t be saved. Private browsing is a common cause. (${e instanceof Error ? e.message : String(e)})` })
  }
}

/** Set by the account layer to queue a change for the server. */
let onChange: (kind: ItemKind, id: string, deleted: boolean) => void = () => undefined
export const watchChanges = (f: typeof onChange) => { onChange = f }
/** What an account remembers about an event. Scores go to the event's own room. */
export const accountView = ({ id, scorerCode, pub, name, date, kind, format, seasonId, finalized }: EventRecord) => ({ id, scorerCode, pub, name, date, kind, format, seasonId, finalized })

const upsert = <T extends { id: string }>(list: T[], item: T) => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item])

/** Reflects a record saved elsewhere (saveEntries). */
export function noteEvent(r: EventRecord): void {
  const old = state.events.find((e) => e.id === r.id)
  if (r.live && r.pub && r.name && (!old?.live || JSON.stringify(accountView(old)) !== JSON.stringify(accountView(r)))) onChange('event', r.id, false)
  set({ events: upsert(state.events, r).sort((a, b) => b.updatedAt - a.updatedAt) })
  announce()
}
export async function removeEvent(id: string): Promise<void> {
  await deleteEvent(id)
  onChange('event', id, true)
  set({ events: state.events.filter((e) => e.id !== id) })
  announce()
}
export async function savePlayers(players: RosterPlayer[]): Promise<void> {
  const tx = (await db()).transaction('roster', 'readwrite')
  for (const p of players) void tx.store.put(p)
  await tx.done
  for (const p of players) onChange('player', p.id, false)
  set({ roster: players.reduce(upsert, state.roster).sort((a, b) => a.name.localeCompare(b.name)) })
  announce()
}
export async function removePlayer(id: string): Promise<void> {
  await (await db()).delete('roster', id)
  onChange('player', id, true)
  set({ roster: state.roster.filter((p) => p.id !== id) })
  announce()
}
export async function saveFormat(c: EventConfig): Promise<void> {
  await (await db()).put('formats', c)
  onChange('format', c.id, false)
  set({ formats: upsert(state.formats, c) })
  announce()
}
export async function removeFormat(id: string): Promise<void> {
  await (await db()).delete('formats', id)
  onChange('format', id, true)
  set({ formats: state.formats.filter((f) => f.id !== id) })
  announce()
}
export async function saveSeason(s: SeasonConfig): Promise<void> {
  await (await db()).put('seasons', s)
  onChange('season', s.id, false)
  set({ seasons: upsert(state.seasons, s) })
  announce()
}
export async function removeSeason(id: string): Promise<void> {
  await (await db()).delete('seasons', id)
  onChange('season', id, true)
  set({ seasons: state.seasons.filter((s) => s.id !== id) })
  announce()
}
export async function saveClaim(c: Claim): Promise<void> {
  await (await db()).put('claims', c)
  onChange('claim', c.id, false)
  set({ claims: upsert(state.claims, c) })
  announce()
}
export async function removeClaim(id: string): Promise<void> {
  await (await db()).delete('claims', id)
  onChange('claim', id, true)
  set({ claims: state.claims.filter((c) => c.id !== id) })
  announce()
}
export async function saveAccount(account: AccountState | null): Promise<void> {
  const d = await db()
  if (account) await d.put('kv', account, 'account')
  else await d.delete('kv', 'account')
  set({ account })
  announce()
}
export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const settings = { ...state.settings, ...patch }
  set({ settings })
  await (await db()).put('kv', settings, 'settings')
  announce()
}
