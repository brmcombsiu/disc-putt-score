import { CLOUD } from '../config/site'
import { getLibrary, saveSettings } from '../store/library'
import { fromB64, toB64 } from '../sync/codes'
import { api, cloudConfig } from './account'
import type { FollowRequest, PushTarget } from './types'

export type PushSupport = 'ok' | 'install' | 'blocked' | 'none'

/** iPhone only allows notifications once the app is on the home screen. */
export function pushSupport(): PushSupport {
  if (!CLOUD) return 'none'
  const installed = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) && !installed) return 'install'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'none'
  return Notification.permission === 'denied' ? 'blocked' : 'ok'
}

async function target(create: boolean): Promise<PushTarget | null> {
  const reg = await navigator.serviceWorker.ready
  const { vapid } = await cloudConfig()
  let sub = await reg.pushManager.getSubscription()
  const theirs = sub?.options.applicationServerKey
  if (sub && theirs && toB64(new Uint8Array(theirs)) !== vapid) {
    await sub.unsubscribe()
    sub = null
  }
  sub ??= create ? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64(vapid) }) : null
  const k = sub?.toJSON()
  return k?.endpoint && k.keys?.p256dh && k.keys.auth ? { endpoint: k.endpoint, p256dh: k.keys.p256dh, auth: k.keys.auth } : null
}

/** Must be called from a tap: browsers only show the permission question then. */
export async function turnOn(players: string[], event?: string): Promise<void> {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked. Allow them for this site in your phone’s settings.')
  const t = await target(true)
  if (!t) throw new Error('This browser couldn’t turn on notifications.')
  await api('push', { target: t, players, on: true, ...(event ? { event } : {}) } satisfies FollowRequest)
  await saveSettings({ notify: true })
}
export async function turnOff(): Promise<void> {
  const reg = await navigator.serviceWorker.ready
  const t = await target(false)
  if (t) await api('push', { target: t, players: getLibrary().claims.map((c) => c.id), on: false } satisfies FollowRequest).catch(() => undefined)
  // Unsubscribing also ends anything the server still remembers: its next send is refused and it forgets the phone.
  await (await reg.pushManager.getSubscription())?.unsubscribe()
  await saveSettings({ notify: false })
}

/** Phones replace subscriptions now and then, so tell the server the current one at launch and when claims change. */
export async function refreshPush(event?: string): Promise<void> {
  const { settings, claims } = getLibrary()
  if (!settings.notify || !claims.length || pushSupport() !== 'ok' || Notification.permission !== 'granted') return
  const t = await target(true)
  if (t) await api('push', { target: t, players: claims.map((c) => c.id), on: true, ...(event ? { event } : {}) } satisfies FollowRequest)
}
