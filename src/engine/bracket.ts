import type { BracketConfig } from './types'

export const BYE = 'BYE'

type Source = { seed: number } | { winnerOf: string } | { loserOf: string }

export interface BracketMatch {
  id: string
  label: string
  side: 'W' | 'L' | 'F'
  round: number
  a: string | null
  b: string | null
  winner: string | null
  loser: string | null
  /** Decided by a bye, so nobody plays it. */
  bye: boolean
  /** Both sides known, no result yet. */
  ready: boolean
}

export interface Bracket {
  kind: 'single' | 'double'
  matches: BracketMatch[]
  champion: string | null
}

/** Seed positions so 1 meets 2 only in the final: [1,8,4,5,2,7,3,6] for eight. */
export function seedOrder(size: number): number[] {
  let order = [1]
  while (order.length < size) {
    const n = order.length * 2
    order = order.flatMap((s) => [s, n + 1 - s])
  }
  return order
}

interface Node { id: string; label: string; side: 'W' | 'L' | 'F'; round: number; from: [Source, Source] }

function layout(size: number, kind: 'single' | 'double'): Node[] {
  const nodes: Node[] = []
  const rounds = Math.log2(size)
  const seeds = seedOrder(size)
  const wLabel = (r: number) => (r === rounds ? (kind === 'double' ? 'Winners final' : 'Final') : r === rounds - 1 ? 'Semifinal' : r === rounds - 2 ? 'Quarterfinal' : `Round ${r}`)
  for (let r = 1; r <= rounds; r++) {
    const count = size / 2 ** r
    for (let m = 1; m <= count; m++)
      nodes.push({
        id: `W${r}-${m}`, label: wLabel(r), side: 'W', round: r,
        from: r === 1 ? [{ seed: seeds[2 * m - 2] ?? 0 }, { seed: seeds[2 * m - 1] ?? 0 }] : [{ winnerOf: `W${r - 1}-${2 * m - 1}` }, { winnerOf: `W${r - 1}-${2 * m}` }],
      })
  }
  if (kind === 'single' || rounds < 1) return nodes
  // Losers side: odd rounds pair survivors, even rounds bring in fresh losers (reversed to delay rematches).
  const lRounds = 2 * (rounds - 1)
  for (let r = 1; r <= lRounds; r++) {
    const count = size / 2 ** (Math.floor((r + 1) / 2) + 1)
    for (let m = 1; m <= count; m++) {
      let from: [Source, Source]
      if (r === 1) from = [{ loserOf: `W1-${2 * m - 1}` }, { loserOf: `W1-${2 * m}` }]
      else if (r % 2 === 0) from = [{ winnerOf: `L${r - 1}-${m}` }, { loserOf: `W${r / 2 + 1}-${count + 1 - m}` }]
      else from = [{ winnerOf: `L${r - 1}-${2 * m - 1}` }, { winnerOf: `L${r - 1}-${2 * m}` }]
      nodes.push({ id: `L${r}-${m}`, label: r === lRounds ? 'Losers final' : `Losers round ${r}`, side: 'L', round: r, from })
    }
  }
  const loserSource: Source = lRounds ? { winnerOf: `L${lRounds}-1` } : { loserOf: 'W1-1' }
  nodes.push({ id: 'GF', label: 'Grand final', side: 'F', round: 1, from: [{ winnerOf: `W${rounds}-1` }, loserSource] })
  nodes.push({ id: 'GF2', label: 'Deciding match', side: 'F', round: 2, from: [{ winnerOf: 'GF' }, { loserOf: 'GF' }] })
  return nodes
}

/** Rebuilds the bracket from seeds and results. A result naming someone not in the match is ignored. */
export function buildBracket(config: BracketConfig, winners: ReadonlyMap<string, string>): Bracket {
  const n = config.seeds.length
  if (n < 2) return { kind: config.kind, matches: [], champion: config.seeds[0] ?? null }
  const size = 2 ** Math.ceil(Math.log2(n))
  const done = new Map<string, BracketMatch>()
  const resolve = (s: Source): string | null => {
    if ('seed' in s) return config.seeds[s.seed - 1] ?? BYE
    const m = done.get('winnerOf' in s ? s.winnerOf : s.loserOf)
    return m ? ('winnerOf' in s ? m.winner : m.loser) : null
  }
  const matches: BracketMatch[] = []
  let champion: string | null = null
  for (const node of layout(size, config.kind)) {
    // The deciding match exists only if the unbeaten side lost the grand final.
    if (node.id === 'GF2') {
      const gf = done.get('GF')
      if (!gf?.winner || gf.winner === gf.a) {
        champion = gf?.winner ?? null
        continue
      }
    }
    const a = resolve(node.from[0])
    const b = resolve(node.from[1])
    let winner: string | null = null
    let loser: string | null = null
    const bye = a === BYE || b === BYE
    if (bye && a && b) {
      winner = a === BYE ? b : a
      loser = BYE
    } else if (a && b && !bye) {
      const w = winners.get(node.id)
      if (w === a || w === b) {
        winner = w
        loser = w === a ? b : a
      }
    }
    const m: BracketMatch = { id: node.id, label: node.label, side: node.side, round: node.round, a, b, winner, loser, bye, ready: !!a && !!b && !bye && !winner }
    done.set(node.id, m)
    matches.push(m)
    if (node.id === 'GF2' || (config.kind === 'single' && node.label === 'Final')) champion = winner
  }
  return { kind: config.kind, matches, champion }
}

/** Seeds from best to worst; sides knocked out in the same round share a group. */
export function bracketPlaces(b: Bracket, seeds: readonly string[]): { ids: string[]; won: Map<string, number>; lost: Map<string, number>; exit: string }[] {
  const won = new Map<string, number>()
  const lost = new Map<string, number>()
  const out = new Map<string, { key: number; label: string }>()
  const need = b.kind === 'double' ? 2 : 1
  const weight = { W: 0, L: 100, F: 200 }
  for (const m of b.matches) {
    if (m.bye || !m.winner || !m.loser) continue
    won.set(m.winner, (won.get(m.winner) ?? 0) + 1)
    const n = (lost.get(m.loser) ?? 0) + 1
    lost.set(m.loser, n)
    if (n >= need) out.set(m.loser, { key: weight[m.side] + m.round, label: m.label })
  }
  const key = (id: string) => (id === b.champion ? 2000 : (out.get(id)?.key ?? 1000))
  const groups = new Map<number, string[]>()
  for (const id of seeds) groups.set(key(id), [...(groups.get(key(id)) ?? []), id])
  return [...groups].sort(([x], [y]) => y - x).map(([k, ids]) => ({ ids, won, lost, exit: k === 2000 ? 'Champion' : k === 1000 ? 'Still in' : `Out in ${out.get(ids[0] ?? '')?.label ?? ''}` }))
}

/** Every pairing once, grouped into rounds where nobody plays twice (circle method). */
export function roundRobin(ids: string[]): [string, string][][] {
  const list = ids.length % 2 ? [...ids, BYE] : [...ids]
  const n = list.length
  const rounds: [string, string][][] = []
  for (let r = 0; r < n - 1; r++) {
    const pairs: [string, string][] = []
    for (let i = 0; i < n / 2; i++) {
      const a = list[i] as string
      const b = list[n - 1 - i] as string
      if (a !== BYE && b !== BYE) pairs.push(r % 2 ? [b, a] : [a, b])
    }
    rounds.push(pairs)
    list.splice(1, 0, list.pop() as string)
  }
  return rounds
}

/** Snake seeding: 1-A 2-B 3-B 4-A ... */
export function snakePools(ids: string[], count: number): string[][] {
  const pools: string[][] = Array.from({ length: count }, () => [])
  ids.forEach((id, i) => {
    const row = Math.floor(i / count)
    const k = i % count
    pools[row % 2 ? count - 1 - k : k]?.push(id)
  })
  return pools
}
