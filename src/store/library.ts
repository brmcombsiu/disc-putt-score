import { useSyncExternalStore } from 'react'
import { NS } from '../config/site'
import type { EventConfig, SeasonConfig } from '../engine'
import { db, deleteEvent, DEFAULT_SETTINGS, type EventRecord, type RosterPlayer, type Settings } from './db'

/** Everything on this phone except the logs themselves. */
export interface Library {
  ready: boolean
  error: string
  events: EventRecord[]
  roster: RosterPlayer[]
  formats: EventConfig[]
  seasons: SeasonConfig[]
  settings: Settings
}

let state: Library = { ready: false, error: '', events: [], roster: [], formats: [], seasons: [], settings: DEFAULT_SETTINGS }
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
    const [events, roster, formats, seasons, settings] = await Promise.all([d.getAll('events'), d.getAll('roster'), d.getAll('formats'), d.getAll('seasons'), d.get('kv', 'settings')])
    set({
      ready: true, error: '', events: events.sort((a, b) => b.updatedAt - a.updatedAt), roster: roster.sort((a, b) => a.name.localeCompare(b.name)), formats, seasons,
      settings: { ...DEFAULT_SETTINGS, ...(settings as Partial<Settings> | undefined) },
    })
  } catch (e) {
    set({ ready: true, error: `This browser is blocking storage, so scores can’t be saved. Private browsing is a common cause. (${e instanceof Error ? e.message : String(e)})` })
  }
}

const upsert = <T extends { id: string }>(list: T[], item: T) => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item])

/** Reflects a record saved elsewhere (saveEntries). */
export function noteEvent(r: EventRecord): void {
  set({ events: upsert(state.events, r).sort((a, b) => b.updatedAt - a.updatedAt) })
  announce()
}
export async function removeEvent(id: string): Promise<void> {
  await deleteEvent(id)
  set({ events: state.events.filter((e) => e.id !== id) })
  announce()
}
export async function savePlayers(players: RosterPlayer[]): Promise<void> {
  const tx = (await db()).transaction('roster', 'readwrite')
  for (const p of players) void tx.store.put(p)
  await tx.done
  set({ roster: players.reduce(upsert, state.roster).sort((a, b) => a.name.localeCompare(b.name)) })
  announce()
}
export async function removePlayer(id: string): Promise<void> {
  await (await db()).delete('roster', id)
  set({ roster: state.roster.filter((p) => p.id !== id) })
  announce()
}
export async function saveFormat(c: EventConfig): Promise<void> {
  await (await db()).put('formats', c)
  set({ formats: upsert(state.formats, c) })
  announce()
}
export async function removeFormat(id: string): Promise<void> {
  await (await db()).delete('formats', id)
  set({ formats: state.formats.filter((f) => f.id !== id) })
  announce()
}
export async function saveSeason(s: SeasonConfig): Promise<void> {
  await (await db()).put('seasons', s)
  set({ seasons: upsert(state.seasons, s) })
  announce()
}
export async function removeSeason(id: string): Promise<void> {
  await (await db()).delete('seasons', id)
  set({ seasons: state.seasons.filter((s) => s.id !== id) })
  announce()
}
export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const settings = { ...state.settings, ...patch }
  set({ settings })
  await (await db()).put('kv', settings, 'settings')
  announce()
}
