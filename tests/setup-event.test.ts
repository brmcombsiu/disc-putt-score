import { describe, expect, it } from 'vitest'
import type { EventBody } from '../src/engine'
import { findPreset, PRESETS } from '../src/presets'
import { buildSetup, DEFAULT_SETUP, type SetupOptions } from '../src/ui/setup'
import { player } from './helpers'

const run = (preset: string, n: number, o: Partial<SetupOptions> = {}) => {
  let id = 0
  const players = Array.from({ length: n }, (_, i) => player(`p${i + 1}`, i))
  const { bodies, problems } = buildSetup(findPreset(preset) as (typeof PRESETS)[number], players, { ...DEFAULT_SETUP, order: 'listed', ...o }, () => `id${++id}`, () => 0.4)
  const of = <T extends EventBody['t']>(t: T) => bodies.filter((b): b is Extract<EventBody, { t: T }> => b.t === t)
  return { problems, cards: of('card').map((b) => b.card), sides: of('side').map((b) => b.side), bracket: of('bracket')[0]?.bracket }
}

describe('starting an event', () => {
  it('deals cards and spreads a shotgun start', () => {
    const r = run('ladder', 13, { spread: true })
    expect(r.cards.map((c) => [c.sideIds.length, c.startUnit])).toEqual([[4, 0], [3, 1], [3, 2], [3, 3]])
    // Bowling frames depend on order, so they never spread.
    expect(run('bowling', 8, { spread: true }).cards.every((c) => c.startUnit === 0)).toBe(true)
  })
  it('never leaves one person alone in a game against others', () => {
    for (let n = 2; n <= 30; n++) for (let max = 1; max <= 6; max++) expect(run('skins', n, { perCard: max }).cards.every((c) => c.sideIds.length >= 2)).toBe(true)
  })
  it('draws teams and warns about a short one', () => {
    expect(run('doubles', 4, { teams: 'seeded' }).sides.map((s) => s.name)).toEqual(['p1 & p4', 'p2 & p3'])
    expect(run('doubles', 5).problems[0]).toMatch(/One team is short/)
  })
  it('sets up pairs, pools and brackets', () => {
    const odd = run('race', 5)
    expect([odd.cards.length, odd.problems.length]).toEqual([2, 1])
    const pools = run('race', 8, { matchups: 'pools', pools: 2 })
    expect([pools.cards.length, new Set(pools.cards.map((c) => c.pool)).size]).toEqual([12, 2])
    expect(run('race', 6, { matchups: 'double' }).bracket).toEqual({ kind: 'double', seeds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'] })
  })
})
