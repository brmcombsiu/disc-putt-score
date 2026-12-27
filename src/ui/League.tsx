import { Suspense, use, useEffect, useMemo, useState } from 'react'
import { eraseSeason, fetchSeason, newSeasonKey, shareSeason } from '../cloud/season'
import { APP_NAME, CLOUD } from '../config/site'
import { DEFAULT_SEASON_POINTS, seasonDivisions, seasonStandings, type SeasonRow } from '../engine'
import type { RosterPlayer, SavedSeason } from '../store/db'
import { removePlayer, removeSeason, savePlayers, saveSeason, useLibrary } from '../store/library'
import { loadSeason, type SeasonStandingsData } from '../store/season'
import { parseCode, randomId } from '../sync/codes'
import { attempt, Field, Header, NumberField, say, shareLink, Sheet, Stepper, Toggle } from './components'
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
      }}><input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add names" aria-label="Add players" autoCapitalize="words" /><button className="btn" disabled={!text.trim()}>Add</button></form>
      {list.length > 0 ? <p className="hint">Tap a name to set a handicap or division. Use commas to add several at once.</p> : null}
      {!list.length && <p className="empty">Your regulars go here. They’ll be one tap away at check-in.</p>}
      <div className="list group">{list.map((p) => <button key={p.id} className="format-row slim" onClick={() => setEdit(p)}><span className="grow"><strong>{p.name}</strong></span><span className="hint">{[p.division, p.handicap ? `hcp ${p.handicap}` : ''].filter(Boolean).join(', ')}</span></button>)}</div>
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
  return <main className="page"><Header title="All events" parent="/" />{events.length ? <div className="list group">{events.map((e) => <EventRow key={e.id} e={e} />)}</div> : <p className="empty">Events you start or join show up here.</p>}</main>
}

const blankSeason = (): SavedSeason => ({ id: randomId(10), name: `${new Date().getFullYear()} season`, points: DEFAULT_SEASON_POINTS, participation: 1, bestOf: 0, createdAt: Date.now() })
const seasonLink = (code: string) => `${location.origin}/s/${code}`

export function SeasonPage({ route }: { route: Route }) {
  const { seasons, events } = useLibrary()
  const [edit, setEdit] = useState<SavedSeason | null>(null)
  const [busy, setBusy] = useState(false)
  const season = seasons.find((s) => s.id === route.parts[1])
  const weeks = useMemo(() => events.filter((e) => e.seasonId === season?.id && e.finalized), [events, season])
  // Someone else runs this one, so their page has nights this phone never opened.
  const theirs = CLOUD && !!season?.link && !season.secret
  // Held out here because a component that suspends on first render loses its own state and would reload forever.
  const loading = useMemo((): Promise<Loaded> | null => {
    if (!season) return null
    const local = async () => ({ ...(await loadSeason(season, weeks)), online: false })
    if (theirs && season.link) return fetchSeason(season.link).then((d) => ({ ...d, online: true }), local)
    return weeks.length ? local() : null
  }, [season, weeks, theirs])
  const open = events.filter((e) => e.seasonId === season?.id && !e.finalized)
  const inSeason = events.filter((e) => e.seasonId === season?.id)
  const canShare = CLOUD && !!season && !theirs && (!!season.secret || !inSeason.length || inSeason.some((e) => e.scorerCode))
  const share = (s: SavedSeason) => {
    setBusy(true)
    attempt(shareSeason(s).then((code) => shareLink(s.name, seasonLink(code), `${s.name} standings`)).finally(() => setBusy(false)))
  }
  return (
    <main className="page">
      <Header title={season?.name ?? 'Seasons'} parent="/" />
      {seasons.length > 1 && <div className="chips" role="group" aria-label="Season">{seasons.map((s) => <button key={s.id} className={`chip ${s.id === season?.id ? 'on' : ''}`} aria-pressed={s.id === season?.id} onClick={() => go(`/season/${s.id}`, true)}>{s.name}</button>)}</div>}
      {!season && <p className="empty">{seasons.length ? 'Pick a season.' : 'A season adds up points from every league night you make final.'}</p>}
      {season && (loading ? <Suspense fallback={<p className="loading">Adding it up…</p>}><Table promise={loading} theirs={theirs} /></Suspense> : <p className="empty">No final results yet. Choose this season when you start a league night, then make the results final.</p>)}
      {open.length > 0 && <section aria-labelledby="h-notfinal"><h2 id="h-notfinal">Not final yet</h2><div className="list">{open.map((e) => <EventRow key={e.id} e={e} />)}</div></section>}
      {season && canShare && (
        <section aria-labelledby="h-share">
          <h2 id="h-share">Share the standings</h2>
          <p>Anyone with the link can see them. They update when you make a night final. Only nights saved online are included.</p>
          <button className={`btn ${weeks.length ? 'primary' : ''}`} disabled={busy} onClick={() => share(season)}>{busy ? 'Getting the link…' : 'Send season link'}</button>
        </section>
      )}
      {!CLOUD && season && !inSeason.every((e) => e.scorerCode) && <p className="hint">Only nights opened on this phone are counted.</p>}
      <div className="actions">
        {season && !theirs && <button className="btn" onClick={() => setEdit(season)}>Season settings</button>}
        {season && theirs && <button className="btn quiet" onClick={() => attempt(removeSeason(season.id).then(() => go('/season', true)), 'Removed from this phone.')}>Remove from this phone</button>}
        <button className={`btn ${season ? '' : 'primary'}`} onClick={() => setEdit(blankSeason())}>New season</button>
      </div>
      {edit && <SeasonSheet key={edit.id} initial={edit} exists={seasons.some((s) => s.id === edit.id)} onClose={() => setEdit(null)} />}
    </main>
  )
}

/** A season's public page, for people with the link and nothing else. */
export function PublicSeason({ route }: { route: Route }) {
  const code = parseCode(`V${route.parts[1] ?? ''}`)?.code ?? ''
  const [tries, setTries] = useState(0)
  const [state, setState] = useState<{ data?: Loaded; error?: string }>({})
  useEffect(() => {
    if (!CLOUD || !code) return
    let stale = false
    const load = () => void fetchSeason(code).then((d) => { if (!stale) setState({ data: { ...d, online: true } }) }, (e: unknown) => { if (!stale) setState((s) => (s.data ? s : { error: e instanceof Error ? e.message : String(e) })) })
    // Coming back to the page later shows the latest night.
    const seen = () => { if (document.visibilityState === 'visible') load() }
    load()
    document.addEventListener('visibilitychange', seen)
    return () => { stale = true; document.removeEventListener('visibilitychange', seen) }
  }, [code, tries])
  const { data, error } = state
  useEffect(() => { if (data) document.title = `${data.season.name} | ${APP_NAME}` }, [data])
  return (
    <main className="page">
      <Header title={data?.season.name ?? 'Season standings'} parent="/" />
      {!CLOUD || !code ? <p>This link is incomplete. Ask for it again.</p>
        : data ? <Standings data={data} />
        : error ? <><p>{error}</p><button className="btn" onClick={() => { setState({}); setTries(tries + 1) }}>Try again</button></>
        : <p className="loading" role="status">Adding it up…</p>}
    </main>
  )
}

interface Loaded extends SeasonStandingsData { online: boolean }

function Table({ promise, theirs }: { promise: Promise<Loaded>; theirs: boolean }) {
  const data = use(promise)
  return <>{theirs && !data.online && <p className="note">Couldn’t reach the season page, so this only counts nights opened on this phone.</p>}<Standings data={data} /></>
}

function Standings({ data }: { data: Loaded }) {
  const { season, weeks, names, stats } = data
  const { roster } = useLibrary()
  const [open, setOpen] = useState<SeasonRow | null>(null)
  const divisions = season.byDivision ? seasonDivisions(weeks) : []
  const [picked, setPicked] = useState<string | null>(null)
  const division = divisions.find((d) => d === picked) ?? divisions[0]
  const rows = seasonStandings(weeks, season, division)
  // The organizer's own spelling wins on their phone; everyone else sees the event's.
  const name = (id: string) => (data.online ? undefined : roster.find((r) => r.id === id)?.name) ?? names.get(id) ?? '?'
  const s = open && stats.get(open.playerId)
  return (
    <>
      {divisions.length > 1 && <div className="chips" role="group" aria-label="Division">{divisions.map((d) => <button key={d} className={`chip ${d === division ? 'on' : ''}`} aria-pressed={d === division} onClick={() => setPicked(d)}>{d || 'No division'}</button>)}</div>}
      <p className="hint">{weeks.length} {weeks.length === 1 ? 'night' : 'nights'}{season.bestOf ? `, best ${season.bestOf} count` : ''}</p>
      {!weeks.length && <p className="empty">No final results yet. Standings show up here after the first night is final.</p>}
      <ol className="standings">{rows.map((r) => <li key={r.playerId} className={r.place === 1 ? 'lead' : ''}><button onClick={() => setOpen(r)}><span className="place">{r.tied ? 'T' : ''}{r.place}</span><span className="who"><span>{name(r.playerId)}</span><span className="who-sub">{r.weeks.length} {r.weeks.length === 1 ? 'night' : 'nights'}{r.wins ? `, ${r.wins} ${r.wins === 1 ? 'win' : 'wins'}` : ''}</span></span><span className="total">{r.total}</span></button></li>)}</ol>
      {open && (
        <Sheet title={name(open.playerId)} onClose={() => setOpen(null)}>
          {s && <dl className="stats"><div><dt>Made</dt><dd>{s.makes}/{s.thrown}</dd></div><div><dt>Percent</dt><dd>{s.thrown ? Math.round((100 * s.makes) / s.thrown) : 0}%</dd></div><div><dt>First putt</dt><dd>{s.firstThrown ? Math.round((100 * s.firstMakes) / s.firstThrown) : 0}%</dd></div><div><dt>Best run</dt><dd>{s.bestStreak}</dd></div></dl>}
          <ul className="payouts">{open.weeks.map((w) => <li key={w.eventId} className={w.counted ? '' : 'dim'}><span className="grow">{showDate(weeks.find((n) => n.eventId === w.eventId)?.date ?? '')}, placed {w.place}{w.counted ? '' : ' (dropped)'}</span><strong>{w.points}</strong></li>)}</ul>
        </Sheet>
      )}
    </>
  )
}

function SeasonSheet({ initial, exists, onClose }: { initial: SavedSeason; exists: boolean; onClose: () => void }) {
  const [s, setS] = useState(initial)
  const [text, setText] = useState(initial.points.join(', '))
  const points = text.split(/[\s,]+/).filter(Boolean).map(Number)
  const ok = s.name.trim() && points.length > 0 && points.length <= 200 && points.every(Number.isFinite) && Number.isFinite(s.participation)
  const [leaving, setLeaving] = useState(false)
  // A new season gets its public page's key now, so every night in it can carry the link.
  const save = async () => saveSeason({ ...s, ...(CLOUD && !exists ? await newSeasonKey() : {}), name: s.name.trim(), points })
  // The page goes first: without this phone's key nobody could take it down later.
  const remove = async () => {
    if (CLOUD && s.secret) await eraseSeason(s)
    await removeSeason(s.id)
  }
  if (leaving)
    return (
      <Sheet title={`Delete ${initial.name}?`} onClose={onClose}>
        <p>Its events are kept.{CLOUD && s.secret ? ' The standings link stops working for everyone.' : ''}</p>
        <button className="btn danger big" onClick={() => attempt(remove().then(() => { onClose(); go('/season', true); say('Season deleted. Its events are still here.') }))}>Delete season</button>
      </Sheet>
    )
  return (
    <Sheet title={exists ? 'Season settings' : 'New season'} onClose={onClose}>
      <Field label="Name"><input value={s.name} maxLength={60} onChange={(e) => setS({ ...s, name: e.target.value })} /></Field>
      <Field label="Points for 1st, 2nd, 3rd…"><input value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <NumberField label="Points for showing up" hint="Everyone gets at least this many." value={s.participation} onChange={(participation) => setS({ ...s, participation })} />
      <Stepper label="Best nights that count" value={s.bestOf} min={0} max={52} format={(n) => (n ? String(n) : 'All')} onChange={(bestOf) => setS({ ...s, bestOf })} />
      <Toggle label="Separate standings for each division" hint="Players are placed and earn points among their own division. Set divisions under Players." checked={!!s.byDivision} onChange={(byDivision) => setS({ ...s, byDivision })} />
      <button className="btn primary big" disabled={!ok} onClick={() => { attempt(save().then(() => { onClose(); go(`/season/${s.id}`, true) })) }}>Save</button>
      {exists && <button className="btn quiet" onClick={() => setLeaving(true)}>Delete season</button>}
    </Sheet>
  )
}
