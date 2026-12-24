import { Suspense, use, useMemo, useState } from 'react'
import { DEFAULT_SEASON_POINTS, playerStats, project, seasonStandings, type PlayerStats, type SeasonConfig, type SeasonRow } from '../engine'
import { loadLog, type EventRecord, type RosterPlayer } from '../store/db'
import { removePlayer, removeSeason, savePlayers, saveSeason, useLibrary } from '../store/library'
import { randomId } from '../sync/codes'
import { attempt, Field, Header, NumberField, say, Sheet, Stepper } from './components'
import { newPlayer } from './Create'
import { EventRow, showDate } from './Home'
import { go, type Route } from './router'

export function Players() {
  const { roster } = useLibrary()
  const [edit, setEdit] = useState<RosterPlayer | null>(null)
  const [text, setText] = useState('')
  const list = roster.filter((p) => !p.archived)
  return (
    <main className="page">
      <Header title="Players" parent="/" />
      <form className="add-row" onSubmit={(e) => {
        e.preventDefault()
        const fresh = text.split(',').map((n) => n.trim().slice(0, 40)).filter((n) => n && !roster.some((p) => !p.archived && p.name.toLowerCase() === n.toLowerCase())).map(newPlayer)
        attempt(savePlayers(fresh))
        setText('')
      }}><input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add names, separated by commas" aria-label="Add players" autoCapitalize="words" /><button className="btn" disabled={!text.trim()}>Add</button></form>
      {!list.length && <p className="empty">Your regulars go here. They’ll be one tap away at check-in.</p>}
      <div className="list">{list.map((p) => <button key={p.id} className="format-row slim" onClick={() => setEdit(p)}><span className="grow"><strong>{p.name}</strong></span><span className="hint">{[p.division, p.handicap ? `hcp ${p.handicap}` : ''].filter(Boolean).join(', ')}</span></button>)}</div>
      {edit && (
        <Sheet title={edit.name} onClose={() => setEdit(null)}>
          <Field label="Name"><input value={edit.name} maxLength={40} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <div className="grid"><NumberField label="Handicap" value={edit.handicap} onChange={(handicap) => setEdit({ ...edit, handicap })} /><Field label="Division"><input value={edit.division ?? ''} maxLength={30} onChange={(e) => setEdit({ ...edit, division: e.target.value })} /></Field></div>
          <p className="hint">Points added in point formats, or strokes taken off in stroke play.</p>
          <button className="btn primary big" disabled={!edit.name.trim() || !Number.isFinite(edit.handicap)} onClick={() => { attempt(savePlayers([{ ...edit, name: edit.name.trim() }]), 'Saved'); setEdit(null) }}>Save</button>
          <button className="btn quiet" onClick={() => { attempt(removePlayer(edit.id), 'Removed. Past events keep their scores.'); setEdit(null) }}>Remove from roster</button>
        </Sheet>
      )}
    </main>
  )
}

export function Events() {
  const { events } = useLibrary()
  return <main className="page"><Header title="All events" parent="/" />{events.length ? <div className="list">{events.map((e) => <EventRow key={e.id} e={e} />)}</div> : <p className="empty">Events you start or join show up here.</p>}</main>
}

const blankSeason = (): SeasonConfig => ({ id: randomId(10), name: `${new Date().getFullYear()} season`, points: DEFAULT_SEASON_POINTS, participation: 1, bestOf: 0 })

export function SeasonPage({ route }: { route: Route }) {
  const { seasons, events } = useLibrary()
  const [edit, setEdit] = useState<SeasonConfig | null>(null)
  const season = seasons.find((s) => s.id === route.parts[1])
  const weeks = useMemo(() => events.filter((e) => e.seasonId === season?.id && e.finalized), [events, season])
  // Held out here because a component that suspends on first render loses its own state and would reload forever.
  const loading = useMemo(() => (season && weeks.length ? loadSeason(season, weeks) : null), [season, weeks])
  const open = events.filter((e) => e.seasonId === season?.id && !e.finalized)
  return (
    <main className="page">
      <Header title={season?.name ?? 'Seasons'} parent="/" />
      {seasons.length > 1 && <div className="chips" role="group" aria-label="Season">{seasons.map((s) => <button key={s.id} className={`chip ${s.id === season?.id ? 'on' : ''}`} aria-pressed={s.id === season?.id} onClick={() => go(`/season/${s.id}`, true)}>{s.name}</button>)}</div>}
      {!season && <p className="empty">{seasons.length ? 'Pick a season.' : 'A season adds up points from every league night you make final.'}</p>}
      {season && (loading ? <Suspense fallback={<p className="loading">Adding it up…</p>}><Table season={season} promise={loading} /></Suspense> : <p className="empty">No final results yet. Choose this season when you start a league night, then make the results final.</p>)}
      {open.length > 0 && <section aria-labelledby="h-notfinal"><h2 id="h-notfinal">Not final yet</h2><div className="list">{open.map((e) => <EventRow key={e.id} e={e} />)}</div></section>}
      <div className="actions">
        {season && <button className="btn" onClick={() => setEdit(season)}>Season settings</button>}
        <button className={`btn ${season ? '' : 'primary'}`} onClick={() => setEdit(blankSeason())}>New season</button>
      </div>
      {edit && <SeasonSheet key={edit.id} initial={edit} exists={seasons.some((s) => s.id === edit.id)} onClose={() => setEdit(null)} />}
    </main>
  )
}

interface Loaded { rows: SeasonRow[]; names: Map<string, string>; stats: Map<string, PlayerStats>; nights: { id: string; date: string }[] }

async function loadSeason(season: SeasonConfig, records: EventRecord[]): Promise<Loaded> {
  const names = new Map<string, string>()
  const stats = new Map<string, PlayerStats>()
  const weeks = []
  for (const r of [...records].sort((a, b) => a.date.localeCompare(b.date))) {
    const p = project((await loadLog(r.id)).sort((a, b) => a.lamport - b.lamport || (a.writer < b.writer ? -1 : a.writer > b.writer ? 1 : 0) || a.seq - b.seq))
    if (!p) continue
    for (const x of p.folded.players.values()) names.set(x.id, x.name)
    for (const [id, s] of playerStats(p.folded, p.config)) {
      const t = stats.get(id)
      stats.set(id, t ? { ...t, makes: t.makes + s.makes, thrown: t.thrown + s.thrown, firstMakes: t.firstMakes + s.firstMakes, firstThrown: t.firstThrown + s.firstThrown, bestStreak: Math.max(t.bestStreak, s.bestStreak) } : s)
    }
    weeks.push({ eventId: r.id, name: r.name, date: r.date, standings: p.standings, sides: p.sides })
  }
  return { rows: seasonStandings(weeks, season), names, stats, nights: weeks.map((w) => ({ id: w.eventId, date: w.date })) }
}

function Table({ season, promise }: { season: SeasonConfig; promise: Promise<Loaded> }) {
  const { rows, names, stats, nights } = use(promise)
  const { roster } = useLibrary()
  const [open, setOpen] = useState<SeasonRow | null>(null)
  const name = (id: string) => roster.find((r) => r.id === id)?.name ?? names.get(id) ?? '?'
  const s = open && stats.get(open.playerId)
  return (
    <>
      <p className="hint">{nights.length} {nights.length === 1 ? 'night' : 'nights'}{season.bestOf ? `, best ${season.bestOf} count` : ''}</p>
      <ol className="standings">{rows.map((r) => <li key={r.playerId} className={r.place === 1 ? 'lead' : ''}><button onClick={() => setOpen(r)}><span className="place">{r.tied ? 'T' : ''}{r.place}</span><span className="who"><span>{name(r.playerId)}</span><span className="who-sub">{r.weeks.length} {r.weeks.length === 1 ? 'night' : 'nights'}{r.wins ? `, ${r.wins} ${r.wins === 1 ? 'win' : 'wins'}` : ''}</span></span><span className="total">{r.total}</span></button></li>)}</ol>
      {open && (
        <Sheet title={name(open.playerId)} onClose={() => setOpen(null)}>
          {s && <dl className="stats"><div><dt>Made</dt><dd>{s.makes}/{s.thrown}</dd></div><div><dt>Percent</dt><dd>{s.thrown ? Math.round((100 * s.makes) / s.thrown) : 0}%</dd></div><div><dt>First putt</dt><dd>{s.firstThrown ? Math.round((100 * s.firstMakes) / s.firstThrown) : 0}%</dd></div><div><dt>Best run</dt><dd>{s.bestStreak}</dd></div></dl>}
          <ul className="payouts">{open.weeks.map((w) => <li key={w.eventId} className={w.counted ? '' : 'dim'}><span className="grow">{showDate(nights.find((n) => n.id === w.eventId)?.date ?? '')}, placed {w.place}{w.counted ? '' : ' (dropped)'}</span><strong>{w.points}</strong></li>)}</ul>
        </Sheet>
      )}
    </>
  )
}

function SeasonSheet({ initial, exists, onClose }: { initial: SeasonConfig; exists: boolean; onClose: () => void }) {
  const [s, setS] = useState(initial)
  const [text, setText] = useState(initial.points.join(', '))
  const points = text.split(/[\s,]+/).filter(Boolean).map(Number)
  const ok = s.name.trim() && points.length > 0 && points.length <= 200 && points.every(Number.isFinite) && Number.isFinite(s.participation)
  return (
    <Sheet title={exists ? 'Season settings' : 'New season'} onClose={onClose}>
      <Field label="Name"><input value={s.name} maxLength={60} onChange={(e) => setS({ ...s, name: e.target.value })} /></Field>
      <Field label="Points for 1st, 2nd, 3rd…"><input value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <NumberField label="Points for showing up" hint="Everyone gets at least this many." value={s.participation} onChange={(participation) => setS({ ...s, participation })} />
      <Stepper label="Best nights that count" value={s.bestOf} min={0} max={52} format={(n) => (n ? String(n) : 'All')} onChange={(bestOf) => setS({ ...s, bestOf })} />
      <button className="btn primary big" disabled={!ok} onClick={() => { attempt(saveSeason({ ...s, name: s.name.trim(), points }).then(() => { onClose(); go(`/season/${s.id}`, true) })) }}>Save</button>
      {exists && <button className="btn quiet" onClick={() => { attempt(removeSeason(s.id).then(() => { onClose(); go('/season', true); say('Season deleted. Its events are still here.') })) }}>Delete season</button>}
    </Sheet>
  )
}
