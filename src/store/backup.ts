import { CLOUD } from '../config/site'
import type { SyncAdapter } from '../sync/adapter'
import type { EventRecord } from './db'
import { getLibrary } from './library'
import { isOpen, LiveEvent } from './live'

export const needsBackup = (r: EventRecord) => r.live && !!r.pub && (!!r.needsLog || (r.cloud ?? 0) < (r.total ?? 1))

let running: Promise<number> | null = null

/** Sends scores left on this phone, and fetches ones it hasn't got, for events that aren't open. */
export function backUpEvents(remote?: () => SyncAdapter, force = CLOUD): Promise<number> {
  if (!force || (typeof navigator !== 'undefined' && navigator.onLine === false)) return Promise.resolve(0)
  return (running ??= run(remote).finally(() => { running = null }))
}

async function run(remote?: () => SyncAdapter): Promise<number> {
  let done = 0
  for (const r of getLibrary().events.filter(needsBackup)) {
    if (isOpen(r.id)) continue
    const live = await LiveEvent.open(r)
    await live.connect({ tabs: false, ...(remote ? { remote: remote() } : {}) })
    const ok = await live.whenBackedUp(12_000)
    const deleted = live.getSnapshot().sync?.state === 'error'
    live.disconnect()
    await live.settled()
    if (ok) done++
    // No connection: the rest would fail the same way.
    else if (!deleted) break
  }
  return done
}
