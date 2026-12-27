import type { PlayerStats, SeasonConfig } from '../engine'
import { canonical } from '../sync/signing'

/** Shapes shared by the app and the server. */
export type ItemKind = 'event' | 'player' | 'format' | 'season' | 'claim'
export const ITEM_KINDS: readonly ItemKind[] = ['event', 'player', 'format', 'season', 'claim']

/** One thing saved in an account. The newest `at` wins when two phones change it. */
export interface Item { kind: ItemKind; id: string; at: number; deleted?: boolean; data?: unknown }
export interface SyncRequest { since: number; items: Item[] }
export interface SyncReply { rev: number; items: Item[] }

export interface Profile { id: string; name: string; email: string; providers: string[] }
export interface CloudConfig { providers: { id: string; name: string }[]; vapid: string }

export interface PushTarget { endpoint: string; p256dh: string; auth: string }
/** Follows players everywhere, or one event's final results. */
export interface FollowRequest { target: PushTarget; players: string[]; event?: string; on: boolean }
export interface Notice { title: string; body: string; path: string; tag: string }

export type ResultStats = Pick<PlayerStats, 'makes' | 'thrown' | 'firstMakes' | 'firstThrown' | 'bestStreak' | 'byDistance'>
/** One player's finish in one event, kept with the player so it follows them between phones. */
export interface PlayerResult { eventId: string; playerId: string; name: string; date: string; format: string; kind: 'league' | 'casual' | 'tournament'; place: number; tied: boolean; of: number; display: string; stats: ResultStats }

/** One finished night, as a season's public page needs it. */
export interface SeasonNight {
  eventId: string; name: string; date: string; format: string
  rows: { id: string; name: string; place: number; tied: boolean; started: boolean; withdrawn: boolean; display: string; division: string; players: { id: string; name: string }[] }[]
}
export interface SeasonPageData { season: SeasonConfig; nights: SeasonNight[] }
/** A change to a season's public page, signed with the season's own key. */
export interface SeasonChange { at: number; season: SeasonConfig; add: string[]; remove: string[]; gone?: boolean }
export const seasonText = (code: string, c: SeasonChange) => `season|${code}|${canonical(c)}`

/** What a scorer signs to remove an event from the server. */
export const eraseText = (eventId: string, at: number) => `erase|${eventId}|${at}`
