export {}
declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: { url: string; revision: string | null }[] }

/**
 * Offline app shell.
 *
 * Other apps on this origin can delete our cache (Putter Test clears every cache but its own when
 * it updates). So every launch checks for missing files and restores them, and a fetch that finds
 * a hole fills it from the network. Scores are in IndexedDB and are never touched here.
 */
const PREFIX = 'disc-putt-score-shell-'
const FILES = self.__WB_MANIFEST
const CACHE = PREFIX + hash(FILES.map((f) => f.url + (f.revision ?? '')).join('|'))
const scoped = (url: string) => new URL(url, self.registration.scope).href
const INDEX = scoped('index.html')
const shell = new Set(FILES.map((f) => scoped(f.url)))

function hash(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
  return h.toString(36)
}

/** Hosts may redirect /index.html to /. Browsers refuse to open a page from a saved redirect, so keep only its contents. */
const plain = (res: Response) => (res.redirected ? new Response(res.body, { status: res.status, headers: res.headers }) : res)

/** Fetches whatever the cache lacks. Resolves true only when everything is present. */
async function fill(): Promise<boolean> {
  const cache = await caches.open(CACHE)
  const have = new Set((await cache.keys()).map((r) => r.url))
  const results = await Promise.all([...shell].filter((u) => !have.has(u)).map(async (u) => {
    try {
      const res = await fetch(u, { cache: 'no-cache' })
      if (!res.ok) return false
      await cache.put(u, plain(res))
      return true
    } catch {
      return false
    }
  }))
  return results.every(Boolean)
}

self.addEventListener('install', (e) => {
  e.waitUntil(fill().then((ok) => { if (!ok) throw new Error('Offline files incomplete') }))
})

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== CACHE) await caches.delete(k)
    await self.clients.claim()
  })())
})

self.addEventListener('message', (e) => {
  const source = e.source
  if ((e.data as { type?: string } | null)?.type !== 'check') return
  e.waitUntil(fill().then((ok) => source?.postMessage({ type: 'offline', ok })))
})

self.addEventListener('fetch', (e) => {
  const { request } = e
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  const key = request.mode === 'navigate' && (url.origin + url.pathname === scoped('./') || url.origin + url.pathname === INDEX) ? INDEX : url.origin + url.pathname
  if (!shell.has(key)) return
  e.respondWith((async () => {
    const cache = await caches.open(CACHE)
    const hit = await cache.match(key)
    if (hit) return hit
    const res = plain(await fetch(request))
    if (res.ok) await cache.put(key, res.clone())
    return res
  })())
})

// ---- notifications, sent by the server on the Cloudflare version
self.addEventListener('push', (e) => {
  let n: { title?: string; body?: string; path?: string; tag?: string } = {}
  try { n = e.data?.json() as typeof n } catch { /* show something anyway: phones require it */ }
  e.waitUntil(self.registration.showNotification(n.title ?? 'Disc Putt Score', { body: n.body ?? '', icon: scoped('icon-192.png'), tag: n.tag ?? 'news', data: { path: n.path ?? '/' } }))
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const { path } = e.notification.data as { path: string }
  e.waitUntil((async () => {
    const url = scoped(`./#${path.startsWith('/') ? path : '/'}`)
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((c) => c.url.startsWith(self.registration.scope))
    if (!open) return void (await self.clients.openWindow(url))
    await open.focus()
    await open.navigate(url).catch(() => null)
  })())
})
