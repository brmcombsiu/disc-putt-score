import { compareEvents, playerStats, project, sideDivision, type PlayerStats, type SeasonConfig, type SeasonWeek } from '../engine'
import { loadLog, type EventRecord } from './db'

/** Everything a standings table needs, from this phone's own events or from the season's public page. */
export interface SeasonStandingsData { season: SeasonConfig; weeks: SeasonWeek[]; names: Map<string, string>; stats: Map<string, PlayerStats> }

export async function loadSeason(season: SeasonConfig, records: readonly EventRecord[]): Promise<SeasonStandingsData> {
  const names = new Map<string, string>()
  const stats = new Map<string, PlayerStats>()
  const weeks: SeasonWeek[] = []
  for (const r of [...records].sort((a, b) => a.date.localeCompare(b.date))) {
    const p = project((await loadLog(r.id)).sort(compareEvents))
    if (!p) continue
    for (const x of p.folded.players.values()) names.set(x.id, x.name)
    for (const [id, s] of playerStats(p.folded, p.config)) {
      const t = stats.get(id)
      stats.set(id, t ? { ...t, makes: t.makes + s.makes, thrown: t.thrown + s.thrown, firstMakes: t.firstMakes + s.firstMakes, firstThrown: t.firstThrown + s.firstThrown, bestStreak: Math.max(t.bestStreak, s.bestStreak) } : s)
    }
    weeks.push({ eventId: r.id, name: r.name, date: r.date, standings: p.standings, sides: p.sides, divisionOf: (id) => sideDivision(p.folded, p.sides.get(id)) })
  }
  return { season, weeks, names, stats }
}
