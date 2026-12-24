import { useSyncExternalStore } from 'react'

export type OfflineState = 'checking' | 'ready' | 'partial' | 'unsupported'
let state: OfflineState = 'checking'
const subs = new Set<() => void>()
const set = (s: OfflineState) => { state = s; subs.forEach((f) => f()) }
export const useOfflineState = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => state)

/** Registers the worker, then asks it to confirm every file is really cached and refetch any that aren't. */
export async function startOffline(): Promise<void> {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return set('unsupported')
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent<{ type?: string; ok?: boolean }>) => {
    if (e.data?.type === 'offline') set(e.data.ok ? 'ready' : 'partial')
  })
  const check = () => void navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ type: 'check' }))
  try {
    await navigator.serviceWorker.register(new URL('sw.js', document.baseURI), { scope: './' })
    check()
    window.addEventListener('online', check)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check() })
  } catch {
    set('unsupported')
  }
}
