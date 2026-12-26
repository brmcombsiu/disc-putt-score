import { useEffect, useSyncExternalStore } from 'react'
import { NS, VERSION } from '../config/site'
import { writesDone } from '../store/db'
import { scoresSaved } from '../store/live'
import { say } from './components'
import { parseRoute } from './router'

export type OfflineState = 'checking' | 'ready' | 'partial' | 'unsupported'
let state: OfflineState = 'checking'
const subs = new Set<() => void>()
const set = (s: OfflineState) => { state = s; subs.forEach((f) => f()) }
export const useOfflineState = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => state)

let reg: ServiceWorkerRegistration | null = null
/** This page's own script. Its name changes with every version, so the worker can tell an old page from a current one. */
const page = document.querySelector<HTMLScriptElement>('script[type=module][src]')?.src ?? ''

/** Asks the worker to confirm every file is really cached, refetch any that aren't, and say whether this page is its version. */
async function check(): Promise<void> {
  const worker = (await navigator.serviceWorker.ready).active
  if (!worker) return
  const { ok, current } = await new Promise<{ ok: boolean; current?: boolean }>((done) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = (e: MessageEvent<{ ok: boolean; current?: boolean }>) => { port1.close(); done(e.data) }
    worker.postMessage({ type: 'check', page }, [port2])
  })
  set(ok ? 'ready' : 'partial')
  stale = current === false
  if (stale) void reload()
  else forget()
}

// ---- moving this page to a new version
//
// A new worker takes over as soon as it has every file. The page then reloads itself, but only when nobody
// is using it: just opened, just returned to, in the background, or on arriving at a screen with nothing to fill in.
let stale = false
/** The person pressed the update button, so reload even though they just tapped. */
let wanted = false
/** Tapped since this screen opened or the app came back. */
let touched = false
/** Something on this screen may not be saved yet. Only leaving the screen clears it. */
let entered = false
const holds = new Set<object>()

/** Keeps an update from reloading the page while a component holds something that isn't saved. */
export function useUnsaved(active: boolean): void {
  useEffect(() => {
    if (!active) return
    const key = {}
    holds.add(key)
    return () => { holds.delete(key) }
  }, [active])
}

const where = () => parseRoute(location.hash.replace(/^#/, '') || '/')
/** Whole screens that are one unsaved form. */
const isForm = ([a, , c]: string[]) => a === 'new' || a === 'join' || (a === 'e' && c === 'rules')
const isScoring = ([a, , c]: string[]) => a === 'e' && c === 'score'
const idle = () => !touched && !entered && !holds.size && !document.querySelector('dialog[open]') && !document.activeElement?.matches('input, textarea, select')

const MARK = `${NS}:updating`
const mark = (v?: string): string | null => {
  try {
    if (v !== undefined) sessionStorage.setItem(MARK, v)
    return sessionStorage.getItem(MARK)
  } catch { return null }
}
const forget = () => { try { sessionStorage.removeItem(MARK) } catch { /* storage blocked */ } }

let reloading = false
/** Reloads into the new version once everything is on disk. False when it has to wait. */
async function reload(): Promise<boolean> {
  // The mark means this same page already reloaded and came back unchanged, so don't go round in circles.
  const ready = () => stale && (wanted || (idle() && mark() !== page))
  if (reloading || !ready()) return false
  reloading = true
  // A tap in the next moment would show and then vanish, so take none.
  const root = document.getElementById('root')
  if (root) root.inert = true
  const saved = await Promise.race([
    scoresSaved().then(async (ok) => { if (ok) await writesDone(); return ok }).catch(() => false),
    new Promise<false>((done) => setTimeout(() => done(false), 3000)),
  ])
  if (saved && ready()) {
    mark(page)
    location.reload()
    return true
  }
  if (root) root.inert = false
  reloading = false
  return false
}

function watchUse(): void {
  let path = where().path
  const on = (type: string, f: (e: Event) => void) => document.addEventListener(type, f, { capture: true, passive: true })
  const use = () => {
    touched = true
    if (isForm(where().parts)) entered = true
  }
  on('pointerdown', use)
  on('keydown', use)
  for (const type of ['input', 'change']) on(type, () => { entered = true })
  // Choosing a file puts the app in the background until the file comes back.
  on('click', (e) => { if (e.target instanceof HTMLInputElement && e.target.type === 'file') entered = true })
  window.addEventListener('hashchange', () => {
    const now = where()
    if (now.path === path) return
    path = now.path
    entered = wanted = false
    // On these screens the next tap is moments away.
    touched = isForm(now.parts) || isScoring(now.parts)
    setTimeout(() => void reload(), 200)
  })
  document.addEventListener('visibilitychange', () => {
    touched = false
    void reload()
  })
}

const lookForUpdate = () => { if (navigator.onLine) reg?.update().catch(() => undefined) }

/** The Settings button. Resolves with what to tell the person, or nothing when the page is about to reload. */
export async function checkForUpdate(): Promise<string | undefined> {
  if (!navigator.onLine) return 'No signal. Connect, then check again.'
  if (!reg) return 'This browser can’t check. Reload the page to get the latest version.'
  wanted = true
  try {
    await reg.update()
  } catch {
    wanted = false
    return 'Couldn’t check for updates. Try again when you have signal.'
  }
  const next = reg.installing ?? reg.waiting
  if (next) {
    say('Getting the new version…')
    const ok = await new Promise<boolean>((done) => {
      const look = () => { if (next.state === 'activated' || next.state === 'redundant') done(next.state === 'activated') }
      next.addEventListener('statechange', look)
      look()
    })
    if (!ok) {
      wanted = false
      return 'The new version didn’t finish downloading. Try again with a stronger signal.'
    }
  }
  await check()
  if (reloading) return
  wanted = false
  return stale ? 'The new version is ready. It opens once everything here is saved.' : `You have the latest version, ${VERSION}.`
}

/** Registers the worker, keeps its files complete, and brings in new versions as they come out. */
export async function startOffline(): Promise<void> {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return set('unsupported')
  const from = mark()
  if (from && from !== page) say(`Updated to version ${VERSION}.`)
  watchUse()
  const confirm = () => void check().catch(() => undefined)
  navigator.serviceWorker.addEventListener('controllerchange', confirm)
  try {
    reg = await navigator.serviceWorker.register(new URL('sw.js', document.baseURI), { scope: './', updateViaCache: 'none' })
    confirm()
    lookForUpdate()
    const again = () => { confirm(); lookForUpdate() }
    window.addEventListener('online', again)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') again() })
  } catch {
    set('unsupported')
  }
}
