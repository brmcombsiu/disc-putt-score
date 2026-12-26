import { describe, expect, it } from 'vitest'
import { allPayouts, distanceAt, project, seasonDivisions, seasonStandings, sideDivision, suggestPercents, validateConfig, type EventBody, type EventConfig, type SeasonConfig, type SeasonWeek } from '../src/engine'
import { findPreset } from '../src/presets'
import { currentSeason, publicSeason } from '../src/store/library'
import { isLogEvent, isSeason } from '../src/sync/guard'
import { describeRules } from '../src/ui/describe'
import { admit, bestCard, DEFAULT_SETUP, redeal, untouched } from '../src/ui/setup'
import { Game, player } from './helpers'

const league = findPreset('tworounds') as EventConfig
let n = 0
const id = () => `id${++n}`
const cards = (g: Game) => g.p.cards.map((c) => `${c.label}: ${c.sideIds.join(' ')}`)
const all = (g: Game, bodies: EventBody[]) => bodies.forEach((b) => g.add(b))

describe('two rounds, short then long', () => {
  it('is 12 stations, two putts, a point a make, everyone short before anyone goes long', () => {
    expect(validateConfig(league)).toEqual([])
    const g = new Game(league, ['a', 'b'])
    for (let i = 0; i < 24; i++) g.play('xx')
    expect(g.next()).toMatchObject({ round: 1, unitLabel: 'Station 1' })
    for (let i = 0; i < 24; i++) g.play('xo')
    expect(g.card().done).toBe(true)
    expect([g.score('a'), g.score('b')]).toEqual([36, 36])
    expect(describeRules(league).join(' ')).toContain('Round 1: Short putts, then Round 2: Long putts.')
  })
  it('uses each round’s own distance and falls back to the shared one', () => {
    const c: EventConfig = { ...league, structure: { ...league.structure, units: league.structure.units.map((u, i) => (i ? { ...u, distanceFt: 20 } : { ...u, roundFt: [15, 30] })) } }
    expect(validateConfig(c)).toEqual([])
    const [first, second] = c.structure.units
    expect(first && second && [distanceAt(first, 0), distanceAt(first, 1), distanceAt(second, 1)]).toEqual([15, 30, 20])
    const g = new Game(c, ['a'])
    expect(g.next()?.distanceFt).toBe(15)
    for (let i = 0; i < 12; i++) g.play('xx')
    expect(g.next()?.distanceFt).toBe(30)
  })
})

describe('points that don’t come from a putt', () => {
  it('adds and takes away, and can be undone', () => {
    const g = new Game(league, ['a', 'b']).play('xx xx')
    g.add({ t: 'adjust', playerId: 'a', points: -2, reason: 'Late' })
    const bonus = g.add({ t: 'adjust', playerId: 'b', points: 3, reason: '' })
    expect([g.score('a'), g.score('b')]).toEqual([0, 5])
    expect(g.places()).toBe('1:b 2:a')
    g.add({ t: 'void', targets: [bonus.id] })
    expect(g.score('b')).toBe(2)
  })
})

describe('checking in before cards', () => {
  it('deals the people who are here and deals again until someone putts', () => {
    const g = new Game(league, ['a', 'b', 'c', 'd', 'e'], { cards: [] })
    expect(g.p.unassigned).toHaveLength(5)
    all(g, redeal(g.p, { ...DEFAULT_SETUP, order: 'listed', perCard: 3 }, id, () => 0).bodies)
    expect(g.p.cards.flatMap((c) => c.sideIds).sort()).toEqual(['a', 'b', 'c', 'd', 'e'])
    g.add({ t: 'player', player: { ...player('e'), status: 'withdrawn' } })
    all(g, redeal(g.p, { ...DEFAULT_SETUP, order: 'listed', perCard: 2 }, id, () => 0).bodies)
    expect(g.p.cards.map((c) => c.sideIds.length)).toEqual([2, 2])
    expect(g.p.folded.meta.setup?.perCard).toBe(2)
    expect(untouched(g.p)).toBe(true)
    g.play('x', g.p.cards[0]?.id)
    expect(untouched(g.p)).toBe(false)
  })
  it('replaces teams rather than adding more', () => {
    const g = new Game(findPreset('doubles') as EventConfig, ['a', 'b', 'c', 'd'], { cards: [] })
    for (let i = 0; i < 2; i++) all(g, redeal(g.p, DEFAULT_SETUP, id, () => 0.3).bodies)
    expect(g.p.sides.size).toBe(2)
    expect(g.p.unassigned).toEqual([])
  })
})

describe('late arrivals', () => {
  const night = () => new Game(league, ['a', 'b', 'c', 'd', 'e'], { cards: [{ sideIds: ['a'] }, { sideIds: ['b', 'c'] }, { sideIds: ['d', 'e'] }] })
  it('go to a card that hasn’t started and has room', () => {
    const g = night().play('x', 'c1')
    expect(bestCard(g.p, g.p.cards, 4)?.id).toBe('c2')
    // Full cards that haven't started still beat one that has.
    expect(bestCard(g.p, g.p.cards, 2)?.id).toBe('c2')
    all(g, admit(g.p, [player('x'), player('y')], 'auto', id))
    expect(cards(g)).toEqual(['Card 1: a', 'Card 2: b c x', 'Card 3: d e y'])
  })
  it('go where the scorer says', () => {
    const g = night()
    all(g, admit(g.p, [player('x')], 'c3', id))
    all(g, admit(g.p, [player('y')], 'new', id))
    all(g, admit(g.p, [player('z')], 'later', id))
    expect(cards(g)).toEqual(['Card 1: a', 'Card 2: b c', 'Card 3: d e x', 'Card 4: y'])
    expect(g.p.unassigned).toEqual(['z'])
  })
})

const inDivision = (g: Game, who: Record<string, string>) => { for (const [k, division] of Object.entries(who)) g.add({ t: 'player', player: { ...player(k), division } }); return g }
const week = (g: Game, eventId: string): SeasonWeek => { const { p } = g; return { eventId, name: eventId, date: `2026-01-0${eventId.slice(1)}`, standings: p.standings, sides: p.sides, divisionOf: (s) => sideDivision(p.folded, p.sides.get(s)) } }

describe('divisions', () => {
  const night = () => inDivision(new Game(league, ['a', 'b', 'c', 'd']).play('xx xo xo oo'), { a: 'Pro', b: 'Am', c: 'Am' })
  const season: SeasonConfig = { id: 's', name: 'S', points: [10, 6, 3], participation: 1, bestOf: 0, byDivision: true }
  it('pays each division its own purse', () => {
    const { p } = night()
    const by = (s: { sideId: string }) => sideDivision(p.folded, p.sides.get(s.sideId))
    const purse = { buyInCents: 500, addedCents: 0, feeCents: 100, percents: [100] }
    const r = allPayouts(p.standings, { ...purse, divisions: [{ name: 'Pro', ...purse, buyInCents: 1000 }, { name: 'Am', ...purse }] }, by)
    expect(r.map((x) => [x.name, x.entries, x.purseCents, x.lines.map((l) => [l.name, l.place, l.cents])])).toEqual([['Pro', 1, 900, [['a', 1, 900]]], ['Am', 2, 800, [['b', 1, 400], ['c', 1, 400]]]])
    expect(allPayouts(p.standings, purse, by)).toMatchObject([{ name: '', entries: 4, purseCents: 1600 }])
  })
  it('places a season within each division', () => {
    const weeks = [week(night(), 'w1'), week(night(), 'w2')]
    expect(seasonDivisions(weeks)).toEqual(['Am', 'Pro', ''])
    const rows = (d?: string) => seasonStandings(weeks, season, d).map((r) => `${r.place}:${r.playerId}=${r.total}`)
    expect(rows('Pro')).toEqual(['1:a=20'])
    expect(rows('Am')).toEqual(['1:b=16', '1:c=16'])
    expect(rows()).toEqual(['1:a=20', '2:b=9', '2:c=9', '4:d=2'])
  })
})

describe('people who checked in but never putted', () => {
  it('get no place, prize or season points', () => {
    const g = new Game(league, ['a', 'b', 'c'], { cards: [{ sideIds: ['a', 'b'] }] }).play('oo xo')
    g.add({ t: 'finalized' })
    expect(g.p.standings.map((s) => s.sideId)).toEqual(['b', 'a', 'c'])
    expect(seasonStandings([week(g, 'w1')], { id: 's', name: 'S', points: [5, 3], participation: 1, bestOf: 0 }).map((r) => r.playerId)).toEqual(['b', 'a'])
    expect(allPayouts(g.p.standings, { buyInCents: 500, addedCents: 0, feeCents: 0, percents: suggestPercents(2) }, () => '')[0]).toMatchObject({ entries: 2, purseCents: 1000, lines: [{ sideId: 'b', cents: 1000 }] })
  })
})

describe('seasons on this phone', () => {
  const season = (sid: string, more = {}) => ({ id: sid, name: sid, points: [1], participation: 1, bestOf: 0, ...more })
  it('opens on the one last played, with other people’s last', () => {
    const events = [{ seasonId: 'old', date: '2026-03-01' }, { seasonId: 'theirs', date: '2026-12-01' }] as never
    const seasons = [season('a', { createdAt: Date.parse('2025-01-01') }), season('old'), season('theirs', { link: 'X' })]
    expect(currentSeason({ seasons, events })?.id).toBe('old')
    expect(currentSeason({ seasons: [], events })).toBeUndefined()
  })
  it('never puts its key where others can read it', () => {
    const s = publicSeason(season('a', { secret: 'KEY', link: '0123456789AB', createdAt: 1, removed: ['x'], byDivision: true }))
    expect(s).toEqual({ id: 'a', name: 'a', points: [1], participation: 1, bestOf: 0, byDivision: true, link: '0123456789AB' })
    expect(isSeason(s)).toBe(true)
  })
})

describe('what a player’s own phone may change', () => {
  const KEY = 'k'.repeat(43)
  const own = (g: Game, body: EventBody) => { const e = g.add(body, 'phone'); e.key = KEY; return e }
  const two = () => new Game(league, ['a', 'b', 'c', 'd'], { cards: [{ sideIds: ['a', 'b'] }, { sideIds: ['c', 'd'] }] })
  const shot = (cardId: string, playerId: string): EventBody => ({ t: 'attempt', cardId, playerId, round: 0, unitId: 's1', attempt: 0, outcome: 'make' })
  it('counts for everyone on its card once allowed, and nothing before or elsewhere', () => {
    const g = two()
    own(g, shot('c1', 'a'))
    g.add({ t: 'grant', pub: KEY, playerId: 'a' })
    own(g, shot('c1', 'b'))
    own(g, shot('c2', 'c'))
    own(g, shot('c2', 'a'))
    own(g, { t: 'finalized' })
    own(g, { t: 'player', player: { ...player('a'), handicap: 9 } })
    const { folded } = g.p
    expect(folded.denied.size).toBe(5)
    expect(folded.finalized).toBe(false)
    expect([g.score('a'), g.score('b')]).toEqual([0, 1])
    expect(g.score('c', 'c2')).toBe(0)
  })
  it('undoes only putts on its card, and stops when turned off', () => {
    const g = two()
    g.add({ t: 'grant', pub: KEY, playerId: 'a' })
    const theirs = g.putt('make', {}, 'c2')
    const mine = g.putt('make', {}, 'c1')
    own(g, { t: 'void', targets: [theirs.id] })
    own(g, { t: 'void', targets: [mine.id] })
    expect([g.score('c', 'c2'), g.score('a')]).toEqual([1, 0])
    own(g, shot('c1', 'a'))
    g.add({ t: 'grant', pub: KEY, playerId: 'a', off: true })
    own(g, shot('c1', 'b'))
    // What it entered while allowed still stands.
    expect([g.score('a'), g.score('b')]).toEqual([1, 0])
  })
  it('refuses malformed new entries', () => {
    const isEventBody = (body: unknown) => isLogEvent({ id: 'w-1', eventId: 'E', writer: 'w', seq: 1, lamport: 1, at: 0, by: 'w', sig: 'x', body }, 'E')
    expect(isEventBody({ t: 'adjust', playerId: 'a', points: 1, reason: '' })).toBe(true)
    expect(isEventBody({ t: 'adjust', playerId: 'a', points: Infinity, reason: '' })).toBe(false)
    expect(isEventBody({ t: 'grant', pub: 'short', playerId: 'a' })).toBe(false)
    expect(isEventBody({ t: 'grant', pub: KEY, playerId: 'a' })).toBe(true)
  })
  it('replays the same whatever order entries arrive in', () => {
    const g = two()
    g.add({ t: 'grant', pub: KEY, playerId: 'a' })
    own(g, shot('c1', 'a'))
    const a = JSON.stringify(g.p.standings)
    expect(JSON.stringify(project([...g.log].reverse().sort((x, y) => x.lamport - y.lamport))?.standings)).toBe(a)
  })
})
