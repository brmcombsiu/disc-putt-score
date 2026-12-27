import { dealCards, drawTeams, isBracketable, isFieldContest, roundRobin, shuffle, snakePools, type Card, type CardSetup, type EventBody, type EventConfig, type Player, type Projection, type Rng, type Side } from '../engine'

export type Matchups = CardSetup['matchups']
export type SetupOptions = CardSetup

export const DEFAULT_SETUP: SetupOptions = { perCard: 4, order: 'random', spread: false, teams: 'random', matchups: 'pairs', pools: 2 }

/** Starting elsewhere only makes sense when every unit stands alone. */
export const canSpread = (c: EventConfig) => isFieldContest(c.contest) && c.scorer.kind !== 'bowling' && c.structure.units.length > 1

const names = (ids: string[], players: Player[]) => ids.map((id) => players.find((p) => p.id === id)?.name ?? '?').join(' & ')

/** Turns check-in choices into log entries. `id` and `rng` are passed in so this stays testable. */
export function buildSetup(config: EventConfig, players: Player[], o: SetupOptions, id: () => string, rng: Rng): { bodies: EventBody[]; problems: string[] } {
  const bodies: EventBody[] = players.map((player) => ({ t: 'player', player }))
  const problems: string[] = []
  const ids = players.map((p) => p.id)
  let sideIds = ids
  if (config.sides.size > 1) {
    // Seeded draws use handicap: the lowest is taken as the strongest.
    const seeded = [...players].sort((a, b) => a.handicap - b.handicap).map((p) => p.id)
    const teams = o.teams === 'listed' ? dealTeams(ids, config.sides.size) : drawTeams(o.teams === 'seeded' ? seeded : ids, config.sides.size, o.teams === 'seeded' ? 'seeded' : 'random', rng)
    if (teams.some((t) => t.length < config.sides.size)) problems.push(`${players.length} players don’t divide into teams of ${config.sides.size}. One team is short.`)
    const sides: Side[] = teams.map((playerIds) => ({ id: id(), playerIds, name: names(playerIds, players) }))
    bodies.push(...sides.map((side): EventBody => ({ t: 'side', side })))
    sideIds = sides.map((s) => s.id)
  }
  const order = o.order === 'random' ? shuffle(sideIds, rng) : sideIds
  const card = (list: string[], i: number, extra: Partial<Card> = {}): EventBody => ({ t: 'card', card: { id: id(), label: `Card ${i + 1}`, sideIds: list, startUnit: 0, ...extra } })

  if (isBracketable(config.contest)) {
    if (order.length < 2) problems.push('Head-to-head play needs at least two sides.')
    if (o.matchups === 'single' || o.matchups === 'double') {
      bodies.push({ t: 'bracket', bracket: { kind: o.matchups, seeds: order } })
      return { bodies, problems }
    }
    if (o.matchups === 'pairs') {
      if (order.length % 2) problems.push('Odd number of sides: one sits out this round.')
      for (let i = 0; i + 1 < order.length; i += 2) bodies.push(card([order[i] as string, order[i + 1] as string], i / 2, { label: `Match ${i / 2 + 1}` }))
      return { bodies, problems }
    }
    const pools = o.matchups === 'pools' ? snakePools(order, Math.min(o.pools, Math.max(1, Math.floor(order.length / 2)))) : [order]
    let n = 0
    pools.forEach((pool, p) =>
      roundRobin(pool).forEach((round) => round.forEach((pair) => {
        n++
        bodies.push(card(pair, 0, { label: `Match ${n}`, ...(pools.length > 1 ? { pool: `Pool ${String.fromCharCode(65 + p)}` } : {}) }))
      })),
    )
    return { bodies, problems }
  }
  if (!isFieldContest(config.contest) && order.length < 2) problems.push('This game needs at least two sides.')
  const spread = o.spread && canSpread(config)
  let hands = dealCards(order, o.perCard)
  // A game decided on the card can't leave someone alone on one.
  for (let max = o.perCard + 1; !isFieldContest(config.contest) && hands.length > 1 && hands.some((h) => h.length < 2); max++) hands = dealCards(order, max)
  hands.forEach((hand, i) => bodies.push(card(hand, i, { startUnit: spread ? i % config.structure.units.length : 0 })))
  if (!players.length) problems.push('Add at least one player.')
  return { bodies, problems }
}

/** Deals cards for everyone already checked in, replacing any cards dealt before. */
export function redeal(p: Projection, o: SetupOptions, id: () => string, rng: Rng): { bodies: EventBody[]; problems: string[] } {
  const players = [...p.folded.players.values()].filter((x) => x.status === 'active')
  const { bodies, problems } = buildSetup(p.config, players, o, id, rng)
  return {
    problems,
    bodies: [
      ...p.cards.map((c): EventBody => ({ t: 'card-removed', cardId: c.id })),
      ...[...p.folded.sides.keys()].map((sideId): EventBody => ({ t: 'side-removed', sideId })),
      { t: 'meta', patch: { setup: o } },
      ...bodies.filter((b) => b.t !== 'player'),
    ],
  }
}

/** Where a late arrival should go: a card that hasn't started and has room, else the smallest that hasn't started, else the smallest. */
export function bestCard(p: Projection, cards: readonly Card[], perCard = p.folded.meta.setup?.perCard ?? DEFAULT_SETUP.perCard): Card | undefined {
  const rank = (c: Card) => { const fresh = !p.results.get(c.id)?.started; return fresh && c.sideIds.length < perCard ? 0 : fresh ? 1 : 2 }
  return cards.filter((c) => !c.closed).sort((a, b) => rank(a) - rank(b) || a.sideIds.length - b.sideIds.length)[0]
}

/** Nothing scored yet, so cards can still be dealt over. */
export const untouched = (p: Projection) => !p.folded.finalized && !p.folded.attempts.size && !p.folded.bracketResults.size

/** 'auto' picks a card, 'later' leaves them off, 'new' starts one; anything else is a card's ID. */
export type Where = 'auto' | 'later' | 'new' | (string & {})

/** Log entries that check people in and put them on a card. */
export function admit(p: Projection, players: Player[], where: Where, id: () => string): EventBody[] {
  const bodies: EventBody[] = players.map((player) => ({ t: 'player', player }))
  const { size } = p.config.sides
  let sideIds = players.map((x) => x.id)
  if (size > 1) {
    const sides = dealTeams(sideIds, size).map((playerIds): Side => ({ id: id(), playerIds, name: names(playerIds, players) }))
    bodies.push(...sides.map((side): EventBody => ({ t: 'side', side })))
    sideIds = sides.map((s) => s.id)
  }
  if (!sideIds.length || where === 'later' || !isFieldContest(p.config.contest)) return bodies
  if (where === 'new') {
    const n = Math.max(p.cards.length, ...p.cards.map((c) => Number(/^Card (\d+)$/.exec(c.label)?.[1] ?? 0)))
    return [...bodies, { t: 'card', card: { id: id(), label: `Card ${n + 1}`, sideIds, startUnit: 0 } }]
  }
  const cards = p.cards.map((c) => ({ ...c, sideIds: [...c.sideIds] }))
  const touched = new Set<Card>()
  for (const s of sideIds) {
    const c = where === 'auto' ? bestCard(p, cards) : cards.find((x) => x.id === where)
    if (!c) break
    c.sideIds.push(s)
    touched.add(c)
  }
  return [...bodies, ...[...touched].map((card): EventBody => ({ t: 'card', card }))]
}

const dealTeams = (ids: string[], size: number) => Array.from({ length: Math.ceil(ids.length / size) }, (_, i) => ids.slice(i * size, i * size + size))
