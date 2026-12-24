import { useSyncExternalStore } from 'react'

export interface Route { path: string; parts: string[]; query: URLSearchParams }

const read = () => location.hash.replace(/^#/, '') || '/'
export function parseRoute(raw: string): Route {
  const [path = '/', q = ''] = raw.split('?')
  return { path, parts: path.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p) } catch { return p } }), query: new URLSearchParams(q) }
}
const subscribe = (f: () => void) => {
  window.addEventListener('hashchange', f)
  return () => window.removeEventListener('hashchange', f)
}
export const useRoute = () => parseRoute(useSyncExternalStore(subscribe, read))

let moves = 0
export function go(path: string, replace = false): void {
  if (replace) {
    history.replaceState(null, '', `#${path}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  } else {
    moves++
    location.hash = path
  }
}
/** Back within the app, or to a sensible parent when this was the entry page. */
export function back(fallback: string): void {
  if (moves > 0) {
    moves--
    history.back()
  } else go(fallback, true)
}
