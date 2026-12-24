import { snakePools } from './bracket'

export type Rng = () => number

export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const t = a[i] as T
    a[i] = a[j] as T
    a[j] = t
  }
  return a
}

/** Splits into cards as even as possible, never over the limit: 13 at max 4 gives 4,3,3,3. */
export function dealCards(ids: readonly string[], maxPerCard: number): string[][] {
  if (!ids.length) return []
  const count = Math.ceil(ids.length / Math.max(1, maxPerCard))
  const small = Math.floor(ids.length / count)
  const extra = ids.length - small * count
  const out: string[][] = []
  let at = 0
  for (let i = 0; i < count; i++) {
    const n = small + (i < extra ? 1 : 0)
    out.push(ids.slice(at, at + n))
    at += n
  }
  return out
}

/** Draws teams. Seeded draws spread strong players around; leftovers form a short team. */
export function drawTeams(ids: readonly string[], size: number, mode: 'random' | 'seeded', rng: Rng): string[][] {
  const count = Math.ceil(ids.length / size)
  if (mode === 'seeded') return snakePools([...ids], count)
  const mixed = shuffle(ids, rng)
  return Array.from({ length: count }, (_, i) => mixed.slice(i * size, i * size + size))
}
