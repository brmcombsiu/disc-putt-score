import { DurableObject } from 'cloudflare:workers'
import type { Notice, PlayerResult, PushTarget } from '../src/cloud/types'
import type { Env } from './env'
import { sendPush, type Vapid } from './push'

const MAX_PHONES = 10
const MAX_RESULTS = 1000

/** One per roster player: their finishes, and the phones that want to hear about them. */
export class PlayerIndex extends DurableObject<Env> {
  private get kv() { return this.ctx.storage.kv }
  private phones = () => this.kv.get<PushTarget[]>('phones') ?? []

  watched(): boolean {
    return this.phones().length > 0
  }
  follow(target: PushTarget, on: boolean): void {
    const rest = this.phones().filter((p) => p.endpoint !== target.endpoint)
    if (!on && rest.length === this.phones().length) return
    this.kv.put('phones', on ? [...rest, target].slice(-MAX_PHONES) : rest)
  }
  async notify(notice: Notice, vapid: Vapid, origin: string): Promise<void> {
    const gone: string[] = []
    await Promise.all(this.phones().map(async (p) => { if (!(await sendPush(p, notice, vapid, origin))) gone.push(p.endpoint) }))
    if (gone.length) this.kv.put('phones', this.phones().filter((p) => !gone.includes(p.endpoint)))
  }

  publish(r: PlayerResult): void {
    const key = `r:${r.eventId}`
    if (!this.kv.get(key) && [...this.kv.list({ prefix: 'r:' })].length >= MAX_RESULTS) return
    this.kv.put(key, r)
  }
  unpublish(eventId: string): void {
    this.kv.delete(`r:${eventId}`)
  }
  results(): PlayerResult[] {
    return [...this.kv.list<PlayerResult>({ prefix: 'r:' })].map(([, r]) => r)
  }
}
