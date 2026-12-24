import { expect, it } from 'vitest'
import { project } from '../src/engine'
import { findPreset, PRESETS } from '../src/presets'
import { Game } from './helpers'

it('re-scores a 120-player, 3,000-putt night fast enough to run on every tap', () => {
  const ladder = findPreset('ladder') as (typeof PRESETS)[number]
  const names = Array.from({ length: 120 }, (_, i) => `p${i}`)
  const cards = Array.from({ length: 30 }, (_, i) => ({ sideIds: names.slice(i * 4, i * 4 + 4) }))
  const g = new Game(ladder, names, { cards })
  for (const n of names) for (const u of ladder.structure.units) for (let a = 0; a < 5; a++) {
    // Appended directly: the helper re-sorts on every add.
    g.log.push({ id: `x-${n}${u.id}${a}`, eventId: 'E', writer: 'x', seq: g.log.length, lamport: 1000 + g.log.length, at: 0, by: '', body: { t: 'attempt', cardId: 'c1', playerId: n, round: 0, unitId: u.id, attempt: a, outcome: (a + n.length) % 3 ? 'make' : 'miss' } })
  }
  project(g.log)
  const t = performance.now()
  for (let i = 0; i < 5; i++) project(g.log)
  const each = (performance.now() - t) / 5
  console.log(`${each.toFixed(1)} ms per re-score`)
  // Generous for slow CI machines; phones run a few times slower than this.
  expect(each).toBeLessThan(150)
})
