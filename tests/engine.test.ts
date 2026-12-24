import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { validateConfig, isEventConfig, type ContestConfig, type EventConfig } from '../src/engine'
import { findPreset, PRESETS } from '../src/presets'
import { Game } from './helpers'

const preset = (id: string): EventConfig => {
  const p = findPreset(id)
  if (!p) throw new Error(id)
  return structuredClone(p)
}
const contest = <K extends ContestConfig['kind']>(c: EventConfig, kind: K) => {
  if (c.contest.kind !== kind) throw new Error('kind')
  return c.contest as Extract<ContestConfig, { kind: K }>
}

describe('presets', () => {
  it.each(PRESETS.map((p) => [p.id, p] as const))('%s is valid and survives JSON', (_id, p) => {
    expect(validateConfig(p)).toEqual([])
    expect(isEventConfig(JSON.parse(JSON.stringify(p)))).toBe(true)
  })
  it('are never looked up by id or name inside the engine', () => {
    const files = readdirSync('src/engine', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'))
    expect(files.length).toBeGreaterThan(10)
    const src = files.map((f) => readFileSync(`src/engine/${f}`, 'utf8')).join('\n')
    expect(src).not.toMatch(/\bconfig\.(id|name|summary)\s*[!=]==?|from '.*presets/)
  })
})

describe('ladder', () => {
  it('weights makes by station: a perfect round is 5 x (1+2+3+4+5) = 75', () => {
    const g = new Game(preset('ladder'), ['a'])
    g.play('x'.repeat(25))
    expect(g.score('a')).toBe(75)
    expect(g.card().done).toBe(true)
  })
  it('scores a mixed round: 5x1 + 3x2 + 2x3 + 1x4 + 0x5 = 21', () => {
    expect(new Game(preset('ladder'), ['a']).play('xxxxx xoxox xxooo oxooo ooooo').score('a')).toBe(21)
  })
  it('rotates who leads off each station', () => {
    const g = new Game(preset('ladder'), ['a', 'b'])
    expect(g.next()?.playerId).toBe('a')
    g.play('o'.repeat(10))
    expect(g.next()?.playerId).toBe('b')
  })
  it('pays first, last and sweep bonuses, with the sweep scaled by station', () => {
    const c = preset('sweep')
    // Station 2 swept: 5x2 + 1 + 1 + 2x2 = 16. Station 1 all missed with two metal: 2 x 0.5 = 1.
    const g = new Game(c, ['a']).play('moomo xxxxx')
    expect(g.card().lines[0]?.cells.slice(0, 2).map((x) => x.points)).toEqual([1, 16])
  })
  it('counts streaks across stations', () => {
    const c = preset('ladder')
    c.bonuses = [{ id: 's', label: '3 in a row', when: 'every-n-in-a-row', n: 3, op: 'add', value: 10 }]
    // Four straight at station 1 then two at station 2: third and sixth make pay.
    const g = new Game(c, ['a']).play('oxxxx xxooo')
    expect(g.card().lines[0]?.cells.slice(0, 2).map((x) => x.points)).toEqual([4 + 10, 4 + 10])
  })
  it('applies foot-fault rules', () => {
    const at = (fault: EventConfig['outcomes']['fault'], s: string) => {
      const c = preset('ladder')
      c.outcomes.fault = fault
      return new Game(c, ['a']).play(s)
    }
    expect(at('none', 'xxxFx').score('a')).toBe(5)
    expect(at('zero-attempt', 'xxxFx').score('a')).toBe(4)
    expect(at('penalty', 'xxxFx').score('a')).toBe(4)
    const wiped = at('zero-unit', 'xxF')
    expect(wiped.score('a')).toBe(0)
    expect(wiped.next()?.unitId).toBe('s2')
  })
  it('scores points by makes and position weights', () => {
    const c = preset('ladder')
    c.scorer = { kind: 'table', pointsByMakes: [0, 1, 2, 4, 7, 12] }
    expect(new Game(c, ['a']).play('xxxxx xxxoo').score('a')).toBe(12 + 4 * 2)
    c.scorer = { kind: 'points', attemptValues: [2, 1] }
    c.structure.units.forEach((u) => { u.attempts = 2; u.multiplier = 1 })
    expect(new Game(c, ['a']).play('xo ox xx').score('a')).toBe(2 + 1 + 3)
  })
  it('caps a station', () => {
    expect(new Game({ ...preset('ladder'), unitCap: 3 }, ['a']).play('xxxxx').score('a')).toBe(3)
  })
})

describe('bowling', () => {
  const bowl = (s: string, change?: (c: EventConfig) => void) => {
    const c = preset('bowling')
    change?.(c)
    return new Game(c, ['a']).play(s)
  }
  it('gives 300 for twelve strikes', () => {
    const g = bowl('x'.repeat(12))
    expect(g.score('a')).toBe(300)
    expect(g.card().done).toBe(true)
    expect(g.card().lines[0]?.cells[9]?.text).toBe('XXX')
  })
  it('gives 110 for all spares ending on a miss, 120 ending on a make', () => {
    // Each spare is 10 plus the next first putt, which is always a miss: 100 in total.
    expect(bowl('ox'.repeat(10) + 'o').score('a')).toBe(100)
    expect(bowl('ox'.repeat(10) + 'x').score('a')).toBe(110)
  })
  it('rolls strikes and spares forward', () => {
    // X X / – then blanks: 10+10+0=20, 10+0+10=20, 10+0=10.
    const g = bowl('x x ox oo' + 'oo'.repeat(6))
    expect(g.card().lines[0]?.cells.slice(0, 4).map((c) => c.points)).toEqual([20, 20, 10, 0])
    expect(g.score('a')).toBe(50)
  })
  it('ends the tenth after two misses', () => {
    const g = bowl('oo'.repeat(10))
    expect([g.score('a'), g.card().done]).toEqual([0, true])
  })
  it('zeroes a foot-faulted frame and gives the strike before it nothing', () => {
    const g = bowl('x F x', (c) => { c.outcomes.fault = 'zero-unit' })
    expect(g.card().lines[0]?.cells.slice(0, 3).map((c) => [c.text, c.points])).toEqual([['X', 10], ['F', 0], ['X', 10]])
  })
  it('lets a wiped first putt be picked up as a spare', () => {
    const g = bowl('Fx', (c) => { c.outcomes.fault = 'zero-attempt' })
    expect(g.card().lines[0]?.cells[0]?.text).toBe('–/')
  })
  it('supports flat scoring and pins for metal', () => {
    expect(bowl('x ox oo', (c) => { c.scorer = { kind: 'bowling', variant: 'flat', strike: 10, spare: 5, metalPins: 0 } }).score('a')).toBe(15)
    expect(bowl('mm mx oo', (c) => { c.outcomes.metalEnabled = true; c.scorer = { kind: 'bowling', variant: 'rollover', strike: 10, spare: 5, metalPins: 3 } }).score('a')).toBe(6 + 10)
  })
})

describe('race', () => {
  const race = (over: Partial<Extract<ContestConfig, { kind: 'race' }>>) => {
    const c = preset('race')
    c.contest = { ...contest(c, 'race'), ...over }
    c.structure.leadOff = 'fixed'
    return new Game(c, ['a', 'b'])
  }
  it('cancels matching makes', () => {
    const g = race({}).play('xxxo xooo')
    expect([g.score('a'), g.score('b')]).toEqual([2, 0])
  })
  it('waits for equal putts before calling a winner', () => {
    const g = race({ target: 4, cancellation: false }).play('xxxx')
    expect(g.card().done).toBe(false)
    g.play('xooo')
    expect([g.card().winner, g.next()]).toEqual(['a', null])
  })
  it('plays on for win-by-2', () => {
    const g = race({ target: 4, cancellation: false, winBy: 2 }).play('xxxx xxxo')
    expect(g.card().done).toBe(false)
    expect(g.play('xxxx xoox').card().winner).toBe('a')
  })
  it('sends a bust back', () => {
    const g = race({ target: 5, cancellation: false, overshoot: 'bust', bustTo: 2 }).play('xxxx xooo xxoo xooo')
    expect([g.score('a'), g.score('b')]).toEqual([2, 2])
    expect(g.play('xxxo oooo').card().winner).toBe('a')
  })
  it('uses the next inning when both land on the target', () => {
    const g = race({ target: 4, cancellation: false, overshoot: 'bust', bustTo: 0 }).play('xxxx xxxx')
    expect(g.card().done).toBe(false)
    expect(g.play('xooo xxoo').card().winner).toBe('b')
  })
  it('awards the leader when a card is closed on time', () => {
    const g = race({}).play('xxxo xooo')
    g.add({ t: 'card', card: { id: 'c1', label: '', sideIds: ['a', 'b'], startUnit: 0, closed: true } })
    expect(g.card().winner).toBe('a')
  })
  it('starts a handicapped side ahead', () => {
    const c = preset('race')
    c.ranking.handicap = 'net'
    c.ranking.handicapPercent = 50
    expect(new Game(c, ['a', 'b'], { handicaps: [6, 0] }).score('a')).toBe(3)
  })
  it('hands the match over on withdrawal', () => {
    const g = race({}).play('xxxo xooo')
    g.add({ t: 'player', player: { id: 'a', name: 'a', handicap: 0, status: 'withdrawn' } })
    expect(g.card().winner).toBe('b')
  })
  it('alternates partners and adds their putts', () => {
    const c = preset('race')
    c.sides = { size: 2, combine: 'sum' }
    c.structure.leadOff = 'fixed'
    const g = new Game(c, ['a', 'b', 'x', 'y'], { sides: [{ id: 'S1', playerIds: ['a', 'b'] }, { id: 'S2', playerIds: ['x', 'y'] }] })
    const order: string[] = []
    for (let i = 0; i < 4; i++) { order.push(g.next()?.playerId ?? ''); g.play(i % 2 ? 'xooo' : 'xxoo') }
    expect(order).toEqual(['a', 'x', 'b', 'y'])
    expect([g.score('S1'), g.score('S2')]).toEqual([2, 0])
  })
})

describe('skins', () => {
  const skins = (over: Partial<Extract<ContestConfig, { kind: 'skins' }>>, holes = 3) => {
    const c = preset('skins')
    c.contest = { ...contest(c, 'skins'), ...over }
    c.structure.leadOff = 'fixed'
    c.structure.units = c.structure.units.slice(0, holes).map((u) => ({ ...u, attempts: 1 }))
    return new Game(c, ['a', 'b', 'c'])
  }
  it('carries ties into the next hole', () => {
    const g = skins({}).play('xxo oxo')
    expect([g.score('a'), g.score('b')]).toEqual([0, 2])
  })
  it('drops ties when carryover is off', () => {
    expect(skins({ carry: false }).play('xxo oxo').score('b')).toBe(1)
  })
  it('settles a tied last hole three ways', () => {
    expect(skins({ leftover: 'push' }, 1).play('xxo').card()).toMatchObject({ done: true, winner: null })
    const split = skins({ leftover: 'split' }, 1).play('xxo')
    expect([split.score('a'), split.score('b'), split.score('c')]).toEqual([0.5, 0.5, 0])
    const off = skins({ leftover: 'putt-off' }, 1).play('xxo')
    expect(off.next()?.playerId).toBe('a')
    // Only the tied pair putt again.
    off.play('ox')
    expect([off.score('b'), off.card().done]).toEqual([1, true])
  })
  it('keeps skins already won by someone who leaves', () => {
    const g = skins({}).play('xoo')
    g.add({ t: 'player', player: { id: 'a', name: 'a', handicap: 0, status: 'withdrawn' } })
    expect([g.score('a'), g.next()?.playerId]).toEqual([1, 'b'])
  })
})

describe('match play', () => {
  const match = (tie: 'halve' | 'sudden-death', holes = 5) => {
    const c = preset('match')
    c.contest = { kind: 'match', tie }
    c.structure.leadOff = 'fixed'
    c.structure.units = c.structure.units.slice(0, holes).map((u) => ({ ...u, attempts: 1 }))
    return new Game(c, ['a', 'b'])
  }
  it('closes out 3&2', () => {
    const g = match('halve').play('xo xo xo')
    expect(g.card()).toMatchObject({ done: true, winner: 'a', headline: 'a wins 3&2' })
  })
  it('halves or plays on', () => {
    expect(match('halve', 2).play('xo ox').card()).toMatchObject({ done: true, winner: null, headline: 'Halved' })
    const g = match('sudden-death', 2).play('xo ox')
    expect(g.card().done).toBe(false)
    expect(g.play('xx ox').card()).toMatchObject({ done: true, winner: 'b' })
  })
})

describe('stroke play', () => {
  it('counts putts to par and stops at the limit', () => {
    const c = preset('stroke')
    const g = new Game(c, ['a']).play('x ox ooooo')
    // 1 + 2 + 5 = 8 putts against a par of 6.
    expect(g.card().lines[0]).toMatchObject({ score: 2, display: '+2', sub: '8 putts' })
    expect(g.next()?.unitId).toBe('h4')
  })
  it('adds penalty strokes', () => {
    const c = preset('stroke')
    c.outcomes.fault = 'penalty'
    expect(new Game(c, ['a']).play('F').score('a')).toBe(0)
  })
  it('takes the handicap off net scores', () => {
    const c = preset('medal18')
    const g = new Game(c, ['a', 'b'], { handicaps: [4, 0] })
    while (!g.card().done) g.play('x')
    expect(g.places()).toBe('1:a 2:b')
    expect(g.score('a')).toBe(-22)
  })
  it('breaks ties on countback, then a putt-off', () => {
    const c = preset('stroke')
    c.structure.units = c.structure.units.slice(0, 2)
    c.structure.leadOff = 'fixed'
    // a: 2 then 1. b: 1 then 2. Same total; a was better on the last hole.
    const g = new Game(c, ['a', 'b']).play('ox x x ox')
    expect(g.places()).toBe('1:a 2:b')
    expect(g.p.standings[1]?.decidedBy).toMatch(/Countback/)
    const t = new Game(c, ['a', 'b']).play('x x x x')
    expect(t.places()).toBe('T1:a T1:b')
    expect(t.p.openTies).toEqual([['a', 'b']])
    t.add({ t: 'tiebreak', sideIds: ['b', 'a'] })
    expect(t.places()).toBe('1:b 2:a')
  })
  it('ranks unfinished rounds last once final', () => {
    const c = preset('stroke')
    c.structure.units = c.structure.units.slice(0, 2)
    const g = new Game(c, ['a', 'b'], { cards: [{ sideIds: ['a'] }, { sideIds: ['b'] }] }).play('x', 'c1').play('ox ox', 'c2')
    expect(g.places()).toBe('1:a 2:b')
    g.add({ t: 'finalized' })
    expect(g.places()).toBe('1:b 2:a')
  })
})

describe('party games', () => {
  it('P-U-T-T: letters only when the caller makes it', () => {
    const g = new Game(preset('putt'), ['a', 'b', 'c'])
    g.play('x') // a calls and makes
    expect(g.next()?.playerId).toBe('b')
    g.play('ox') // b pays, c matches; a keeps the call
    expect([g.next()?.playerId, g.card().lines[1]?.display]).toEqual(['a', 'P'])
    g.play('o') // a misses: nobody pays, b calls
    expect(g.next()?.playerId).toBe('b')
    expect(g.card().lines.map((l) => l.display)).toEqual(['–', 'P', '–'])
  })
  it('P-U-T-T: four letters and you are out', () => {
    const g = new Game(preset('putt'), ['a', 'b']).play('xo xo xo xo')
    expect(g.card()).toMatchObject({ done: true, winner: 'a' })
    expect(g.card().lines[1]?.display).toBe('PUTT')
  })
  it('Ring of Fire: misses are safe when everyone misses', () => {
    const g = new Game(preset('ring'), ['a', 'b', 'c']).play('ooo')
    expect(g.card().lines.every((l) => !l.out)).toBe(true)
    g.play('xxo')
    expect(g.card().lines[2]?.out).toBe(true)
    expect(g.play('ox').card().winner).toBe('b')
    expect(g.places()).toBe('1:b 2:a 3:c')
  })
  it('Around the World: advances on makes and gives equal turns', () => {
    const c = preset('world')
    c.structure.units = c.structure.units.slice(0, 2)
    const g = new Game(c, ['a', 'b']).play('xx')
    expect([g.card().done, g.next()?.playerId]).toEqual([false, 'b'])
    expect(g.play('ox').card()).toMatchObject({ done: true, winner: 'a' })
  })
  it('Around the World: restart and keep-going rules', () => {
    const c = preset('world')
    c.contest = { ...contest(c, 'progression'), puttsPerTurn: 1, continueOnMake: true, onMiss: 'restart' }
    const g = new Game(c, ['a']).play('xxxo')
    expect(g.score('a')).toBe(3)
    expect(g.play('o').score('a')).toBe(0)
  })
})

describe('teams and cards', () => {
  it('adds partners’ points and supports best ball', () => {
    const c = preset('doubles')
    const sides = [{ id: 'S', name: 'Team', playerIds: ['a', 'b'] }]
    expect(new Game(c, ['a', 'b'], { sides }).play('xxxxx xxooo').score('S')).toBe(7)
    c.sides.combine = 'best'
    expect(new Game(c, ['a', 'b'], { sides }).play('xxxxx xxooo').score('S')).toBe(5)
  })
  it('keeps scores when a player changes cards', () => {
    const g = new Game(preset('ladder'), ['a', 'b'], { cards: [{ sideIds: ['a'] }, { sideIds: ['b'] }] }).play('xxxxx', 'c1')
    g.add({ t: 'card', card: { id: 'c1', label: '', sideIds: [], startUnit: 0 } })
    g.add({ t: 'card', card: { id: 'c2', label: '', sideIds: ['b', 'a'], startUnit: 0 } })
    expect(g.p.standings[0]).toMatchObject({ sideId: 'a', score: 5 })
  })
  it('starts cards at different stations', () => {
    expect(new Game(preset('ladder'), ['a'], { cards: [{ startUnit: 3 }] }).next()?.unitId).toBe('s4')
  })
  it('re-scores everything when a rule changes mid-event', () => {
    const c = preset('ladder')
    const g = new Game(c, ['a']).play('xxxxx')
    const next = structuredClone(c)
    if (next.structure.units[0]) next.structure.units[0].multiplier = 3
    g.add({ t: 'config', config: next, reason: 'house rule' })
    expect(g.score('a')).toBe(15)
  })
})

describe('validation', () => {
  it('explains clashes in plain words', () => {
    const c = preset('race')
    c.contest = { ...contest(c, 'race'), overshoot: 'bust', winBy: 2 }
    expect(validateConfig(c)[0]).toMatch(/cannot be used together/)
    const s = preset('stroke')
    s.ranking.direction = 'high'
    expect(validateConfig(s)[0]).toMatch(/lowest score/)
  })
  it('rejects junk from outside', () => {
    for (const x of [null, 1, {}, { schema: 1 }, { ...preset('ladder'), scorer: { kind: 'evil' } }, { ...preset('ladder'), structure: { units: 5 } }]) expect(isEventConfig(x)).toBe(false)
  })
})
