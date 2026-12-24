import { describe, expect, it } from 'vitest'
import { bracketPlaces, buildBracket, computePayouts, dealCards, drawTeams, roundRobin, seasonStandings, seedOrder, snakePools, suggestPercents, weekPoints, type Standing } from '../src/engine'
import { findPreset } from '../src/presets'
import { Game } from './helpers'

const st = (sideId: string, place: number, tied = false, withdrawn = false): Standing => ({ sideId, name: sideId, place, tied, score: 0, display: '', thru: 1, started: true, complete: true, withdrawn })
const pay = (s: Standing[], percents: number[], over = {}) => computePayouts(s, { buyInCents: 500, addedCents: 0, feeCents: 0, percents, ...over })

describe('payouts', () => {
  it('splits the purse', () => {
    const r = pay([st('a', 1), st('b', 2), st('c', 3), st('d', 4)], [50, 30, 20], { feeCents: 100, addedCents: 1000 })
    expect([r.purseCents, r.clubCents, ...r.lines.map((l) => l.cents)]).toEqual([2600, 400, 1300, 780, 520])
  })
  it('pools tied places to the exact cent', () => {
    const r = pay([st('a', 1, true), st('b', 1, true), st('c', 1, true)], [60, 40], { buyInCents: 334 })
    expect(r.lines.map((l) => l.cents)).toEqual([334, 334, 334])
    const odd = pay([st('a', 1, true), st('b', 1, true), st('c', 3)], [100], { buyInCents: 333 })
    expect(odd.lines.map((l) => l.cents)).toEqual([500, 499])
  })
  it('always pays out exactly the purse', () => {
    for (let n = 1; n < 30; n++) {
      const r = pay(Array.from({ length: n }, (_, i) => st(`p${i}`, i + 1)), suggestPercents(n), { buyInCents: 700 + n })
      expect(r.lines.reduce((a, l) => a + l.cents, 0)).toBe(r.purseCents)
    }
  })
  it('skips withdrawn players and handles nobody', () => {
    expect(pay([st('a', 1), st('w', 2, false, true)], [60, 40]).lines).toEqual([{ sideId: 'a', name: 'a', place: 1, cents: 1000 }])
    expect(pay([], [100]).lines).toEqual([])
  })
})

describe('brackets', () => {
  const seeds = (n: number) => Array.from({ length: n }, (_, i) => `s${i + 1}`)
  const run = (n: number, kind: 'single' | 'double', pick: (a: string, b: string, id: string) => string) => {
    const winners = new Map<string, string>()
    let played = 0
    for (;;) {
      const b = buildBracket({ kind, seeds: seeds(n) }, winners)
      const m = b.matches.find((x) => x.ready)
      if (!m) return { b, played }
      winners.set(m.id, pick(m.a ?? '', m.b ?? '', m.id))
      if (++played > 200) throw new Error('stuck')
    }
  }
  const favourite = (a: string, b: string) => (Number(a.slice(1)) < Number(b.slice(1)) ? a : b)
  it('seeds 1 and 2 on opposite sides', () => expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]))
  it('single elimination plays n-1 matches', () => {
    for (let n = 2; n <= 32; n++) {
      const { b, played } = run(n, 'single', favourite)
      expect([b.champion, played]).toEqual(['s1', n - 1])
    }
  })
  it('double elimination plays 2n-2, or 2n-1 with a deciding match', () => {
    for (let n = 2; n <= 32; n++) {
      expect(run(n, 'double', favourite)).toMatchObject({ played: 2 * n - 2, b: { champion: 's1' } })
      const upset = run(n, 'double', (a, b, id) => (id === 'GF' ? b : favourite(a, b)))
      expect([upset.played, upset.b.champion]).toEqual([2 * n - 1, 's1'])
    }
  })
  it('nobody is out of a double elimination before losing twice', () => {
    const losses = new Map<string, number>()
    const { b } = run(13, 'double', (a, c) => (a < c ? a : c))
    for (const m of b.matches) if (m.loser && m.loser !== 'BYE') losses.set(m.loser, (losses.get(m.loser) ?? 0) + 1)
    for (const s of seeds(13)) expect(losses.get(s) ?? 0).toBe(s === b.champion ? (losses.get(s) ?? 0) : 2)
  })
  it('places the field by when they went out', () => {
    const { b } = run(6, 'single', favourite)
    expect(bracketPlaces(b, seeds(6)).map((g) => g.ids.join())).toEqual(['s1', 's2', 's3,s4', 's5,s6'])
    const d = run(4, 'double', favourite)
    expect(bracketPlaces(d.b, seeds(4)).map((g) => g.ids.join())).toEqual(['s1', 's2', 's3', 's4'])
  })
  it('ignores a result for someone not in the match', () => {
    expect(buildBracket({ kind: 'single', seeds: ['a', 'b'] }, new Map([['W1-1', 'zzz']])).champion).toBeNull()
  })
  it('takes winners from cards, and hand-entered results win', () => {
    const c = structuredClone(findPreset('race')) as NonNullable<ReturnType<typeof findPreset>>
    if (c.contest.kind === 'race') c.contest.target = 4
    c.structure.leadOff = 'fixed'
    const g = new Game(c, ['a', 'b'], { cards: [{ bracketMatchId: 'W1-1' }] })
    g.add({ t: 'bracket', bracket: { kind: 'single', seeds: ['a', 'b'] } })
    g.play('xxxx oooo')
    expect(g.p.bracket?.champion).toBe('a')
    g.add({ t: 'bracket-result', matchId: 'W1-1', winner: 'b' })
    expect(g.p.bracket?.champion).toBe('b')
    expect(g.places()).toBe('1:b 2:a')
  })
})

describe('draws', () => {
  it('round robin meets everyone once', () => {
    for (const n of [2, 3, 4, 5, 8]) {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`)
      const games = roundRobin(ids).flat().map((g) => [...g].sort().join())
      expect([games.length, new Set(games).size]).toEqual([(n * (n - 1)) / 2, (n * (n - 1)) / 2])
      for (const round of roundRobin(ids)) expect(new Set(round.flat()).size).toBe(round.length * 2)
    }
  })
  it('deals even cards and snakes pools', () => {
    expect(dealCards(Array.from({ length: 13 }, (_, i) => `${i}`), 4).map((c) => c.length)).toEqual([4, 3, 3, 3])
    expect(snakePools(['1', '2', '3', '4', '5'], 2)).toEqual([['1', '4', '5'], ['2', '3']])
    expect(drawTeams(['1', '2', '3', '4'], 2, 'seeded', () => 0)).toEqual([['1', '4'], ['2', '3']])
    expect(drawTeams(['1', '2', '3'], 2, 'random', () => 0.5).flat().sort()).toEqual(['1', '2', '3'])
  })
})

describe('season', () => {
  const cfg = { id: 's', name: 'S', points: [10, 6, 4], participation: 1, bestOf: 2 }
  it('averages points across a tie', () => {
    expect([...weekPoints([st('a', 1), st('b', 2, true), st('c', 2, true), st('d', 4)], cfg).values()]).toEqual([10, 5, 5, 1])
  })
  it('counts the best weeks only', () => {
    const sides = new Map(['a', 'b'].map((id) => [id, { id, playerIds: [id] }]))
    const wk = (n: number, first: string, second: string) => ({ eventId: `e${n}`, name: '', date: `2026-01-0${n}`, standings: [st(first, 1), st(second, 2)], sides })
    const rows = seasonStandings([wk(1, 'a', 'b'), wk(2, 'b', 'a'), wk(3, 'a', 'b')], cfg)
    expect(rows.map((r) => [r.playerId, r.total, r.place])).toEqual([['a', 20, 1], ['b', 16, 2]])
    expect(rows[0]?.weeks.filter((w) => !w.counted)).toHaveLength(1)
  })
})
