import { isEventConfig, type EventBody, type LogEvent } from '../engine'

/** Shape checks for entries arriving from outside. A bad entry is dropped, never replayed. */
const str = (x: unknown, max = 200): x is string => typeof x === 'string' && x.length <= max
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const nat = (x: unknown, max = 1e6): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= max
const strs = (x: unknown, max = 1000): x is string[] => Array.isArray(x) && x.length <= max && x.every((s) => str(s))
const obj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const opt = (x: unknown, f: (x: unknown) => boolean) => x === undefined || f(x)

function isMeta(m: Record<string, unknown>, partial: boolean): boolean {
  const need = (x: unknown, f: (x: unknown) => boolean) => (partial ? opt(x, f) : f(x))
  return need(m.name, (x) => str(x)) && need(m.date, (x) => str(x, 40)) && need(m.kind, (x) => x === 'league' || x === 'casual' || x === 'tournament') && opt(m.season, isSeason) && opt(m.setup, isSetup)
}

const isSetup = (x: unknown): boolean => obj(x) && nat(x.perCard, 100) && (x.order === 'random' || x.order === 'listed') && typeof x.spread === 'boolean' && ['random', 'seeded', 'listed'].includes(x.teams as string) && ['pairs', 'everyone', 'pools', 'single', 'double'].includes(x.matchups as string) && nat(x.pools, 100)
/** A public key, as written in the log. */
export const isKey = (x: unknown): x is string => typeof x === 'string' && /^[\w-]{43}$/.test(x)
const isPurse = (p: Record<string, unknown>) => nat(p.buyInCents, 1e9) && nat(p.addedCents, 1e9) && nat(p.feeCents, 1e9) && Array.isArray(p.percents) && p.percents.length <= 100 && p.percents.every(num)

export const isSeason = (x: unknown): boolean => obj(x) && opt(x.byDivision, (b) => typeof b === 'boolean') && opt(x.link, (l) => str(l, 20)) && str(x.id) && str(x.name) && Array.isArray(x.points) && x.points.length <= 200 && x.points.every(num) && num(x.participation) && nat(x.bestOf)
export const isPlayer = (x: unknown): boolean => obj(x) && str(x.id) && str(x.name) && num(x.handicap) && opt(x.division, (d) => str(d)) && (x.status === 'active' || x.status === 'withdrawn')

function isBody(b: unknown): b is EventBody {
  if (!obj(b)) return false
  switch (b.t) {
    case 'created': return obj(b.meta) && isMeta(b.meta, false) && isEventConfig(b.config)
    case 'meta': return obj(b.patch) && isMeta(b.patch, true)
    case 'config': return isEventConfig(b.config) && str(b.reason, 500)
    case 'player': return isPlayer(b.player)
    case 'side': return obj(b.side) && str(b.side.id) && opt(b.side.name, (x) => str(x)) && strs(b.side.playerIds, 12)
    case 'side-removed': return str(b.sideId)
    case 'card': {
      const c = b.card
      return obj(c) && str(c.id) && str(c.label) && strs(c.sideIds, 200) && nat(c.startUnit, 100) && opt(c.pool, (x) => str(x)) && opt(c.bracketMatchId, (x) => str(x)) && opt(c.closed, (x) => typeof x === 'boolean')
    }
    case 'card-removed': return str(b.cardId)
    case 'attempt':
      return str(b.cardId) && str(b.playerId) && nat(b.round, 1000) && str(b.unitId) && nat(b.attempt, 1000) && (b.outcome === 'make' || b.outcome === 'miss' || b.outcome === 'metal') &&
        opt(b.fault, (x) => typeof x === 'boolean') && opt(b.replaces, (x) => strs(x, 50)) && opt(b.batch, (x) => str(x)) && opt(b.reason, (x) => str(x, 500))
    case 'adjust': return str(b.playerId) && num(b.points) && Math.abs(b.points) <= 1000 && str(b.reason, 200) && opt(b.cardId, (x) => str(x))
    case 'grant': return isKey(b.pub) && str(b.playerId) && opt(b.off, (x) => typeof x === 'boolean')
    case 'void': return strs(b.targets, 200) && opt(b.reason, (x) => str(x, 500))
    case 'tiebreak': return strs(b.sideIds)
    case 'payout': {
      const p = b.payout
      return obj(p) && isPurse(p) && opt(p.divisions, (d) => Array.isArray(d) && d.length <= 50 && d.every((x) => obj(x) && str(x.name) && isPurse(x)))
    }
    case 'bracket': return b.bracket === null || (obj(b.bracket) && (b.bracket.kind === 'single' || b.bracket.kind === 'double') && strs(b.bracket.seeds, 128))
    case 'bracket-result': return str(b.matchId) && (b.winner === null || str(b.winner)) && opt(b.reason, (x) => str(x, 500))
    case 'finalized': return true
    case 'reopened': return str(b.reason, 500)
    case 'note': return str(b.text, 2000)
    default: return false
  }
}

export function isLogEvent(x: unknown, eventId: string): x is LogEvent {
  return obj(x) && str(x.writer, 40) && nat(x.seq, 1e7) && (x.seq as number) > 0 && x.id === `${x.writer}-${x.seq}` && x.eventId === eventId && nat(x.lamport, 1e9) && num(x.at) && str(x.by, 80) && str(x.sig, 120) && opt(x.key, isKey) && isBody(x.body)
}
