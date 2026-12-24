import type { PayoutConfig, Standing } from './types'

export interface PayoutLine { sideId: string; name: string; place: number; cents: number }
export interface PayoutResult { purseCents: number; clubCents: number; lines: PayoutLine[] }

/** Common splits: pays roughly the top third of the field. */
export function suggestPercents(entries: number): number[] {
  if (entries < 5) return [100]
  if (entries < 8) return [65, 35]
  if (entries < 12) return [50, 30, 20]
  if (entries < 16) return [42, 27, 18, 13]
  return [36, 24, 17, 13, 10]
}

export function computePayouts(standings: readonly Standing[], cfg: PayoutConfig): PayoutResult {
  const entries = standings.length
  const clubCents = Math.min(cfg.feeCents, cfg.buyInCents) * entries
  const purseCents = cfg.buyInCents * entries - clubCents + cfg.addedCents
  const eligible = standings.filter((s) => !s.withdrawn).sort((a, b) => a.place - b.place)
  const percents = cfg.percents.slice(0, eligible.length).map((p) => Math.max(0, p))
  const totalPct = percents.reduce((a, b) => a + b, 0)
  if (!eligible.length || totalPct <= 0) return { purseCents, clubCents, lines: [] }

  // Unused places (small field) are shared out by the same proportions.
  const prizes = percents.map((p) => Math.floor((purseCents * p) / totalPct))
  let spare = purseCents - prizes.reduce((a, b) => a + b, 0)
  for (let i = 0; spare > 0; i = (i + 1) % prizes.length, spare--) prizes[i] = (prizes[i] ?? 0) + 1

  const lines: PayoutLine[] = []
  for (let i = 0; i < eligible.length; ) {
    const place = (eligible[i] as Standing).place
    const group = eligible.filter((s) => s.place === place)
    // Tied sides pool the places they cover; odd cents go one each down the list.
    const pot = prizes.slice(i, i + group.length).reduce((a, b) => a + b, 0)
    const each = Math.floor(pot / group.length)
    const odd = pot - each * group.length
    group.forEach((s, k) => {
      const cents = each + (k < odd ? 1 : 0)
      if (cents > 0) lines.push({ sideId: s.sideId, name: s.name, place, cents })
    })
    i += group.length
  }
  return { purseCents, clubCents, lines }
}

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`
