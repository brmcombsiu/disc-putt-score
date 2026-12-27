import type { EventConfig, LogEvent, Projection } from '../engine'
import { distanceAt, sideName } from '../engine'

/** "Round 2: Long putts", or just "Round 2". */
export const roundName = (c: EventConfig, r: number) => { const n = c.structure.roundNames?.[r]?.trim(); return n ? `Round ${r + 1}: ${n}` : `Round ${r + 1}` }

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** The format's rules as short sentences, generated from its settings. */
export function describeRules(c: EventConfig): string[] {
  const out: string[] = []
  const { units, rounds, unitName } = c.structure
  const k = c.contest
  const s = c.scorer
  const ds = [...new Set(units.flatMap((u) => Array.from({ length: rounds }, (_, r) => distanceAt(u, r) ?? [])).flat())].sort((a, b) => a - b)
  const dist = ds.length ? (ds.length === 1 ? ` from ${ds[0]} ft` : ` from ${ds[0]} to ${ds[ds.length - 1]} ft`) : ''
  if (k.kind === 'elimination') out.push(k.style === 'caller' ? `Match the caller’s make or take a letter. ${k.letters} and you’re out.` : `Miss when someone else makes it and you lose a life. ${plural(k.letters.length, 'life').replace('lifes', 'lives')} each${dist}.`)
  else if (k.kind === 'progression') out.push(`${plural(units.length * rounds, unitName)}${dist}, ${plural(k.puttsPerTurn, 'putt')} per turn. ${k.continueOnMake ? 'Keep going while you make them. ' : ''}${{ stay: 'Miss and you stay put.', 'back-one': 'Miss them all and go back one.', restart: 'Miss them all and start over.' }[k.onMiss]}`)
  else {
    const putts = [...new Set(units.map((u) => u.attempts))]
    const each = s.kind === 'points' || s.kind === 'table' ? `, ${putts.length === 1 ? plural(putts[0] ?? 1, 'putt') : 'varied putts'} each` : ''
    out.push(k.kind === 'race' ? `First to ${k.target}${each}${dist}.` : `${plural(units.length, unitName)}${rounds > 1 ? ` × ${rounds} rounds` : ''}${each}${dist}.`)
    if (rounds > 1 && c.structure.roundNames?.some(Boolean)) out.push(`${Array.from({ length: rounds }, (_, r) => roundName(c, r)).join(', then ')}.`)
  }
  if (k.kind !== 'elimination' && k.kind !== 'progression') {
    if (s.kind === 'points') {
      const mults = new Set(units.map((u) => u.multiplier))
      out.push(`${c.outcomes.make} per make${mults.size > 1 ? `, multiplied by ${unitName} (×${Math.min(...mults)} to ×${Math.max(...mults)})` : ''}.${s.attemptValues ? ` Putts are weighted ${s.attemptValues.join(', ')}.` : ''}`)
    } else if (s.kind === 'table') out.push(`Points for 0, 1, 2… makes: ${s.pointsByMakes.join(', ')}.`)
    else if (s.kind === 'bowling') out.push(s.variant === 'rollover' ? 'Strikes add the next two putts, spares the next one, like tenpin.' : `Strike ${s.strike}, spare ${s.spare}. No rollover.`)
    else out.push(`Putt until it drops, up to ${s.maxStrokes}. Lowest wins.`)
  }
  if (k.kind === 'race') out.push([k.cancellation ? 'Matching points cancel.' : '', k.winBy > 1 ? `Win by ${k.winBy}.` : '', k.overshoot === 'bust' ? `Go over and drop back to ${k.bustTo}.` : ''].filter(Boolean).join(' '))
  if (k.kind === 'skins') out.push(`${k.carry ? 'Ties carry over.' : 'Ties are pushed.'} ${{ push: 'A tied last hole pays nobody.', split: 'A tied last hole is split.', 'putt-off': 'A tied last hole goes to a putt-off.' }[k.leftover]}`)
  if (k.kind === 'match') out.push(k.tie === 'halve' ? 'Level at the end is a half.' : 'Level at the end goes to sudden death.')
  if (c.outcomes.metalEnabled) out.push(s.kind === 'bowling' ? `Metal knocks down ${s.metalPins}.` : `Metal is worth ${c.outcomes.metal}.`)
  if (c.outcomes.fault !== 'none') out.push({ 'zero-attempt': 'A foot fault wipes the putt.', 'zero-unit': `A foot fault zeroes the ${unitName}.`, penalty: `A foot fault costs ${c.outcomes.faultPenalty}.` }[c.outcomes.fault])
  for (const b of c.bonuses) out.push(`${b.label}: ${b.op === 'add' ? `+${b.value}` : `×${b.value}`}${b.scaled ? ' × multiplier' : ''}.`)
  if (c.sides.size > 1) out.push(`Teams of ${c.sides.size}, ${c.sides.combine === 'sum' ? 'scores added together' : 'best score counts'}.`)
  if (c.ranking.handicap === 'net') out.push(`Net: ${c.ranking.handicapPercent}% of handicap.`)
  return out.filter(Boolean)
}

const OUTCOME = { make: 'make', miss: 'miss', metal: 'metal' } as const

/** One history line, in words. */
export function describeEntry(e: LogEvent, p: Projection, byId: ReadonlyMap<string, LogEvent>): string {
  const b = e.body
  const f = p.folded
  const who = (id: string) => f.players.get(id)?.name ?? 'Someone'
  const side = (id: string) => sideName(f, p.sides.get(id))
  switch (b.t) {
    case 'created': return `Event created: ${b.meta.name}, ${b.config.name}`
    case 'meta': return 'Event details changed'
    case 'config': return `Rules changed: ${b.reason || b.config.name}`
    case 'player': return b.player.status === 'withdrawn' ? `${b.player.name} withdrew` : `${b.player.name} checked in${b.player.handicap ? ` (handicap ${b.player.handicap})` : ''}`
    case 'side': return `Team: ${b.side.name ?? side(b.side.id)}`
    case 'side-removed': return 'Team removed'
    case 'card': return `${b.card.label}: ${b.card.sideIds.map(side).join(', ') || 'empty'}${b.card.closed ? ' (ended early)' : ''}`
    case 'card-removed': return 'Card removed'
    case 'attempt': {
      const unit = p.config.structure.units.find((u) => u.id === b.unitId)?.label ?? `${b.unitId === 'turn' ? 'Turn' : 'Shot'} ${b.round + 1}`
      return `${who(b.playerId)}: ${unit}, putt ${b.attempt + 1}, ${OUTCOME[b.outcome]}${b.fault ? ' with foot fault' : ''}${b.replaces?.length ? ' (correction)' : ''}${b.reason ? `. ${b.reason}` : ''}`
    }
    case 'adjust': return `${who(b.playerId)}: ${b.points > 0 ? '+' : ''}${b.points}${b.reason ? ` for ${b.reason}` : ''}`
    case 'grant': return b.off ? `${who(b.playerId)}’s phone can no longer score` : `${who(b.playerId)}’s phone can score their own card`
    case 'void': {
      const first = byId.get(b.targets[0] ?? '')
      return `Undid ${b.targets.length > 1 ? `${b.targets.length} entries` : first ? describeEntry(first, p, new Map()) : 'an entry'}${b.reason ? `. ${b.reason}` : ''}`
    }
    case 'tiebreak': return `Putt-off: ${b.sideIds.map(side).join(', then ')}`
    case 'payout': return 'Payouts changed'
    case 'bracket': return b.bracket ? `Bracket started with ${b.bracket.seeds.length}` : 'Bracket removed'
    case 'bracket-result': return b.winner ? `Match result entered: ${side(b.winner)} wins${b.reason ? `. ${b.reason}` : ''}` : 'Match result cleared'
    case 'finalized': return 'Results made final'
    case 'reopened': return `Reopened${b.reason ? `: ${b.reason}` : ''}`
    case 'note': return b.text
  }
}
