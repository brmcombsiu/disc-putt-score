import { useEffect } from 'react'
import type { Outcome } from '../engine'
import { getLibrary } from '../store/library'

let ctx: AudioContext | null = null

function tone(at: number, freq: number, length: number, gain: number, type: OscillatorType = 'sine'): void {
  if (!ctx) return
  const osc = ctx.createOscillator()
  const g = ctx.createGain()
  osc.type = type
  osc.frequency.value = freq
  g.gain.setValueAtTime(gain, ctx.currentTime + at)
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + length)
  osc.connect(g).connect(ctx.destination)
  osc.start(ctx.currentTime + at)
  osc.stop(ctx.currentTime + at + length)
}

/** Chains for a make, a thud for a miss, a clank for metal. */
export function cue(kind: Outcome | 'undo' | 'sweep' | 'done'): void {
  const { sound, haptics } = getLibrary().settings
  if (haptics && 'vibrate' in navigator) navigator.vibrate({ make: 25, miss: [12, 40, 12], metal: [20, 25, 20], undo: 10, sweep: [20, 30, 20, 30, 60], done: [40, 50, 40] }[kind])
  if (!sound) return
  try {
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
    if (kind === 'make') [2100, 2750, 3300, 2450].forEach((f, i) => tone(i * 0.035, f, 0.16, 0.07, 'triangle'))
    else if (kind === 'miss') tone(0, 130, 0.12, 0.16)
    else if (kind === 'metal') { tone(0, 620, 0.3, 0.09, 'square'); tone(0, 933, 0.22, 0.05, 'square') }
    else if (kind === 'undo') tone(0, 420, 0.06, 0.06)
    else [0, 0.09, 0.18].forEach((t, i) => [1650, 2200, 2900].forEach((f) => tone(t, f * (1 + i * 0.12), 0.25, 0.05, 'triangle')))
  } catch {
    // Audio is a nicety; scoring never depends on it.
  }
}

let lastTap = 0
/** False for the second half of an accidental double tap. */
export function freshTap(): boolean {
  const now = performance.now()
  if (now - lastTap < 140) return false
  lastTap = now
  return true
}

/** Keeps the screen on while mounted, and asks again after the phone drops the lock. */
export function useWakeLock(on: boolean): void {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let gone = false
    const take = () => {
      if (document.visibilityState !== 'visible') return
      navigator.wakeLock.request('screen').then((l) => { if (gone) void l.release(); else lock = l }).catch(() => undefined)
    }
    take()
    document.addEventListener('visibilitychange', take)
    return () => {
      gone = true
      document.removeEventListener('visibilitychange', take)
      void lock?.release()
    }
  }, [on])
}
