import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { foldLog, mergeLogs, project, undoTargets, versionVector, type LogEvent } from '../src/engine'
import { PRESETS, findPreset } from '../src/presets'
import { Game } from './helpers'

const ladder = findPreset('ladder') as (typeof PRESETS)[number]
const view = (log: LogEvent[]) => {
  const p = project(log)
  return JSON.stringify([p?.standings, p && [...p.results.values()], p?.folded.conflicts.map((c) => [c.key, c.winner])])
}

describe('merging logs', () => {
  it('gives the same standings for any order, split or duplication', () => {
    fc.assert(
      fc.property(fc.constantFrom(...PRESETS), fc.array(fc.tuple(fc.constantFrom('x', 'o', 'F'), fc.constantFrom('w1', 'w2', 'w3')), { maxLength: 40 }), fc.array(fc.nat(2), { minLength: 60, maxLength: 60 }), (config, taps, where) => {
        const names = ['a', 'b']
        const g = new Game(config, config.sides.size > 1 ? ['a', 'b', 'c', 'd'] : names, config.sides.size > 1 ? { sides: [{ id: 'S1', playerIds: ['a', 'b'] }, { id: 'S2', playerIds: ['c', 'd'] }] } : {})
        for (const [ch, writer] of taps) {
          const t = g.next()
          if (!t) break
          g.add({ t: 'attempt', cardId: 'c1', playerId: t.playerId, round: t.round, unitId: t.unitId, attempt: t.attempt, outcome: ch === 'o' ? 'miss' : 'make', fault: ch === 'F' }, writer)
        }
        const phones: LogEvent[][] = [[], [], []]
        for (const [n, e] of g.log.entries()) {
          const i = where[n % 60] ?? 0
          phones[i]?.push(e)
          if (e.seq % 2) phones[(i + 1) % 3]?.push(e)
        }
        const [p, q, r] = phones as [LogEvent[], LogEvent[], LogEvent[]]
        const want = view(g.log)
        expect(view(mergeLogs(p, q, r))).toBe(want)
        expect(view(mergeLogs(r.reverse(), mergeLogs(q, p), p))).toBe(want)
      }),
      { numRuns: 150 },
    )
  })
  it('never crashes and always finishes, whatever is tapped', () => {
    fc.assert(
      fc.property(fc.constantFrom(...PRESETS.filter((p) => p.sides.size === 1)), fc.array(fc.boolean(), { minLength: 97, maxLength: 97 }), (config, coin) => {
        const g = new Game(config, ['a', 'b'])
        let i = 0
        while (g.next() && i++ < 250) g.play(coin[i % 97] ? 'x' : 'o')
        const r = g.card()
        expect(r.done || i >= 250).toBe(true)
        expect(r.lines.every((l) => Number.isFinite(l.score))).toBe(true)
        expect(r.progress).toBeLessThanOrEqual(1)
      }),
      { numRuns: 60 },
    )
  })
})

describe('two scorers on one putt', () => {
  const slot = { t: 'attempt', cardId: 'c1', playerId: 'a', round: 0, unitId: 's1', attempt: 0 } as const
  it('ignores matching entries and flags different ones', () => {
    const g = new Game(ladder, ['a'])
    g.add({ ...slot, outcome: 'make' }, 'w1')
    g.add({ ...slot, outcome: 'make' }, 'w2')
    expect([g.score('a'), g.p.folded.conflicts.length]).toEqual([1, 0])
    const third = g.add({ ...slot, outcome: 'miss' }, 'w3')
    expect([g.score('a'), g.p.folded.conflicts.length]).toEqual([0, 1])
    // Resolving means replacing every candidate.
    g.add({ ...slot, outcome: 'make', replaces: ['w1-4', 'w2-1', third.id], reason: 'Checked with the card' })
    expect([g.score('a'), g.p.folded.conflicts.length]).toEqual([1, 0])
  })
  it('does not flag a correction', () => {
    const g = new Game(ladder, ['a'])
    const first = g.add({ ...slot, outcome: 'make' })
    g.add({ ...slot, outcome: 'miss', replaces: [first.id] }, 'w2')
    expect([g.score('a'), g.p.folded.conflicts.length]).toEqual([0, 0])
  })
})

describe('undo', () => {
  const undo = (g: Game) => g.add({ t: 'void', targets: undoTargets(foldLog(g.log), g.log, 'c1').map((e) => e.id) })
  it('removes the last tap but keeps it in the log', () => {
    const g = new Game(ladder, ['a']).play('xx')
    const before = g.log.length
    undo(g)
    expect([g.score('a'), g.log.length]).toEqual([1, before + 1])
    undo(g)
    expect(g.score('a')).toBe(0)
  })
  it('brings back what a correction replaced', () => {
    const g = new Game(ladder, ['a'])
    const e = g.putt('make')
    g.add({ ...(e.body as Extract<LogEvent['body'], { t: 'attempt' }>), outcome: 'miss', replaces: [e.id] })
    expect(g.score('a')).toBe(0)
    undo(g)
    expect(g.score('a')).toBe(1)
  })
  it('undoes a sweep in one go', () => {
    const g = new Game(ladder, ['a']).play('x')
    for (let i = 0; i < 4; i++) g.putt('make', { batch: 'B' })
    undo(g)
    expect(g.score('a')).toBe(1)
  })
  it('clears both copies when two scorers entered the same putt', () => {
    const g = new Game(ladder, ['a'])
    const slot = { t: 'attempt', cardId: 'c1', playerId: 'a', round: 0, unitId: 's1', attempt: 0, outcome: 'make' } as const
    g.add(slot, 'w1')
    g.add(slot, 'w2')
    undo(g)
    expect([g.score('a'), g.next()?.attempt]).toEqual([0, 0])
  })
})

it('version vectors stop at the first gap', () => {
  const g = new Game(ladder, ['a']).play('xxx')
  expect(versionVector(g.log)).toEqual({ w1: 6 })
  expect(versionVector(g.log.filter((e) => e.seq !== 4))).toEqual({ w1: 3 })
})

it('counts scores that arrive after results are final', () => {
  const g = new Game(ladder, ['a']).play('x')
  g.add({ t: 'finalized' })
  g.play('x')
  expect(g.p.folded.lateEntries).toBe(1)
})
