import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { NS } from '../config/site'
import type { ItemKind, Profile } from '../cloud/types'
import type { EventConfig, LogEvent, SeasonConfig } from '../engine'

export interface EventRecord {
  id: string
  /** Present on phones that may score. */
  scorerCode?: string
  pub: string
  name: string
  date: string
  kind: 'league' | 'casual' | 'tournament'
  format: string
  seasonId?: string
  finalized: boolean
  /** Connect to other phones when open. */
  live: boolean
  updatedAt: number
  /** Log writers that belong to this device; with `delivered`, defines the outbox. */
  writers: string[]
  /** Highest entry per writer confirmed held by another device. */
  delivered: Record<string, number>
  /** Entries here, and how many of them the server has confirmed. */
  total?: number
  cloud?: number
  /** Came from the account; the scores still have to be fetched. */
  needsLog?: boolean
  /** This phone's request to be added as a player. */
  ask?: { id: string; name: string; pub?: string }
  /** Secret half of the key this phone signs its owner's card with. Never leaves the phone. */
  phoneKey?: string
  /** Requests the scorer on this phone chose to ignore. */
  ignored?: string[]
}

/** A player on the roster or in an event who is the person using this phone. */
export interface Claim { id: string; name: string }
/** Signed-in account as last seen, so the app knows who you are with no signal. */
export interface AccountState extends Profile { rev: number; expired?: boolean }
export interface Dirty { kind: ItemKind; id: string; at: number; deleted?: boolean }

/** `archived` players were removed from the lists. */
export interface RosterPlayer { id: string; name: string; handicap: number; division?: string; archived?: boolean }

/** A season as its organizer keeps it. `secret` signs changes to the public page and must never go into an event. */
export interface SavedSeason extends SeasonConfig { secret?: string; createdAt?: number; removed?: string[] }

export interface Settings {
  scorerName: string
  theme: 'auto' | 'dark' | 'light'
  sound: boolean
  haptics: boolean
  keepAwake: boolean
  buttonSide: 'right' | 'left'
  turnUrl: string
  turnUser: string
  turnPass: string
  relays: string
  /** This phone gets notifications. */
  notify: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  scorerName: '', theme: 'auto', sound: true, haptics: true, keepAwake: true, buttonSide: 'right', turnUrl: '', turnUser: '', turnPass: '', relays: '', notify: false,
}

interface Schema extends DBSchema {
  events: { key: string; value: EventRecord }
  log: { key: string; value: LogEvent; indexes: { eventId: string } }
  roster: { key: string; value: RosterPlayer }
  formats: { key: string; value: EventConfig }
  seasons: { key: string; value: SavedSeason }
  kv: { key: string; value: unknown }
  claims: { key: string; value: Claim }
  dirty: { key: string; value: Dirty }
}

let dbp: Promise<IDBPDatabase<Schema>> | null = null

export function db(): Promise<IDBPDatabase<Schema>> {
  dbp ??= openDB<Schema>(NS, 2, {
    upgrade(d, from) {
      if (from < 2) {
        d.createObjectStore('claims', { keyPath: 'id' })
        d.createObjectStore('dirty')
      }
      if (from >= 1) return
      d.createObjectStore('events', { keyPath: 'id' })
      d.createObjectStore('log', { keyPath: 'id' }).createIndex('eventId', 'eventId')
      d.createObjectStore('roster', { keyPath: 'id' })
      d.createObjectStore('formats', { keyPath: 'id' })
      d.createObjectStore('seasons', { keyPath: 'id' })
      d.createObjectStore('kv')
    },
    // A newer version in another tab needs this one to let go.
    blocking: (_c, _b, e) => (e.target as IDBDatabase).close(),
    terminated: () => { dbp = null },
  }).catch((e: unknown) => {
    dbp = null
    throw e
  })
  return dbp
}

export const loadLog = async (eventId: string): Promise<LogEvent[]> => (await db()).getAllFromIndex('log', 'eventId', eventId)

/** Resolves once every write already started has landed: the browser runs overlapping write transactions in order. */
export async function writesDone(): Promise<void> {
  const d = await db()
  await d.transaction([...d.objectStoreNames], 'readwrite').done
}

/** Entries and the event summary land in one transaction: both or neither. */
export async function saveEntries(entries: readonly LogEvent[], record: EventRecord): Promise<void> {
  const tx = (await db()).transaction(['log', 'events'], 'readwrite', { durability: 'strict' })
  for (const e of entries) void tx.objectStore('log').put(e)
  // Another tab may have saved its own writers; keep both.
  const old = await tx.objectStore('events').get(record.id)
  const delivered = { ...old?.delivered }
  for (const [w, n] of Object.entries(record.delivered)) delivered[w] = Math.max(delivered[w] ?? 0, n)
  const scorerCode = record.scorerCode ?? old?.scorerCode
  void tx.objectStore('events').put({ ...record, pub: record.pub || (old?.pub ?? ''), writers: [...new Set([...(old?.writers ?? []), ...record.writers])], delivered, ...(scorerCode ? { scorerCode } : {}) })
  await tx.done
}

export async function deleteEvent(id: string): Promise<void> {
  const tx = (await db()).transaction(['log', 'events'], 'readwrite')
  await tx.objectStore('events').delete(id)
  let cur = await tx.objectStore('log').index('eventId').openKeyCursor(id)
  while (cur) {
    void tx.objectStore('log').delete(cur.primaryKey)
    cur = await cur.continue()
  }
  await tx.done
}
