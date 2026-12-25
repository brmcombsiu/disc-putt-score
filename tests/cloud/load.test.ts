import { afterAll, beforeAll, expect, it } from 'vitest'
import { startCloud } from '../../e2e/cloud.mjs'
import { findPreset } from '../../src/presets'
import type { AttemptBody } from '../../src/engine'
import { deriveKeys, newScorerCode, toB64, viewerCode } from '../../src/sync/codes'
import { signEvent } from '../../src/sync/signing'
import { player } from '../helpers'

let cloud: Awaited<ReturnType<typeof startCloud>>
beforeAll(async () => { cloud = await startCloud() }, 60_000)
afterAll(() => cloud.mf.dispose())

it('keeps 40 phones in step through a busy league night', async () => {
  const keys = await deriveKeys(newScorerCode())
  const code = viewerCode(keys.pub)
  const config = findPreset('ladder')
  if (!config) throw new Error()
  const open = async (role: string) => {
    const ws = new WebSocket(`${cloud.url.replace('http', 'ws')}/api/room/${code}`)
    const got = new Map<string, number>()
    const phone = { got, send: (m: unknown) => ws.send(JSON.stringify(m)), close: () => ws.close() }
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)) as { t: string; events?: { id: string }[]; vv?: Record<string, number> }; if (m.t === 'events') for (const x of m.events ?? []) got.set(x.id, performance.now()) }
    await new Promise((r) => { ws.onopen = r })
    phone.send({ t: 'hello', vv: {}, pub: toB64(keys.pub), name: role, role })
    return phone
  }
  const scorers = await Promise.all(Array.from({ length: 10 }, () => open('scorer')))
  const fans = await Promise.all(Array.from({ length: 30 }, () => open('viewer')))
  const seq = scorers.map(() => 0)
  const sent = new Map<string, number>()
  let lamport = 0
  const write = (i: number, bodies: Parameters<typeof signEvent>[0]['body'][]) => {
    const events = bodies.map((body) => signEvent({ id: `w${i}-${++(seq[i] as number)}`, eventId: code, writer: `w${i}`, seq: seq[i] as number, lamport: ++lamport, at: Date.now(), by: 'S', body }, keys))
    for (const e of events) sent.set(e.id, performance.now())
    scorers[i]?.send({ t: 'events', events })
  }
  write(0, [{ t: 'created', meta: { name: 'L', date: '2026-01-01', kind: 'league' }, config }, ...Array.from({ length: 40 }, (_, i) => ({ t: 'player' as const, player: player(`p${i}`) }))])
  for (let n = 0; n < 1000; n++) {
    const i = n % 10
    write(i, [{ t: 'attempt', cardId: `c${i}`, playerId: `p${i}`, round: 0, unitId: `s${1 + (Math.floor(n / 50) % 5)}`, attempt: Math.floor(n / 10) % 5, outcome: n % 3 ? 'make' : 'miss' } satisfies AttemptBody])
    if (i === 9) await new Promise((r) => setTimeout(r, 100))
  }
  // About 100 putts a second, some 30 times a busy league's pace.
  const deadline = Date.now() + 15_000
  while (fans.some((f) => f.got.size < sent.size) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25))
  expect(fans.map((f) => f.got.size)).toEqual(fans.map(() => sent.size))
  const waits = fans.flatMap((f) => [...f.got].map(([id, t]) => t - (sent.get(id) ?? t))).sort((a, b) => a - b)
  const p95 = Math.round(waits[Math.floor(waits.length * 0.95)] ?? 0)
  console.log(`1000 putts to 30 viewers: median ${Math.round(waits[waits.length >> 1] ?? 0)} ms, 95% within ${p95} ms`)
  expect(p95).toBeLessThan(2000)
  for (const p of [...scorers, ...fans]) p.close()
}, 40_000)
