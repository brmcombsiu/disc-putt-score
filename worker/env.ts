import type { Account, Directory } from './account'
import type { PlayerIndex } from './player'
import type { EventRoom } from './room'
import type { SeasonBook } from './season'

export interface Env {
  ASSETS: Fetcher
  ROOM: DurableObjectNamespace<EventRoom>
  ACCOUNT: DurableObjectNamespace<Account>
  DIRECTORY: DurableObjectNamespace<Directory>
  PLAYER: DurableObjectNamespace<PlayerIndex>
  SEASON: DurableObjectNamespace<SeasonBook>
  LIMIT?: RateLimit
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  MICROSOFT_CLIENT_ID?: string
  MICROSOFT_CLIENT_SECRET?: string
  DISCORD_CLIENT_ID?: string
  DISCORD_CLIENT_SECRET?: string
  FACEBOOK_CLIENT_ID?: string
  FACEBOOK_CLIENT_SECRET?: string
}
export const directory = (env: Env) => env.DIRECTORY.get(env.DIRECTORY.idFromName('main'))
export const player = (env: Env, id: string) => env.PLAYER.get(env.PLAYER.idFromName(id))
export const room = (env: Env, code: string) => env.ROOM.get(env.ROOM.idFromName(code))
export const account = (env: Env, id: string) => env.ACCOUNT.get(env.ACCOUNT.idFromName(id))
export const seasonBook = (env: Env, code: string) => env.SEASON.get(env.SEASON.idFromName(code))
