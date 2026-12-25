import { useMemo, useState } from 'react'
import { isBracketable, isFieldContest, type EventConfig, type EventMeta, type Player } from '../engine'
import { CLOUD } from '../config/site'
import { findPreset } from '../presets'
import type { RosterPlayer } from '../store/db'
import { removeFormat, saveFormat, savePlayers, saveSettings, useLibrary } from '../store/library'
import { startEvent } from '../store/live'
import { randomId } from '../sync/codes'
import { formatLink } from '../sync/share'
import { attempt, Choice, Field, Header, say, shareLink, Sheet, Stepper, Toggle } from './components'
import { describeRules } from './describe'
import { FormatEditor } from './FormatEditor'
import { back, go, type Route } from './router'
import { buildSetup, canSpread, DEFAULT_SETUP, type Matchups, type SetupOptions } from './setup'

export const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const weekday = () => new Date().toLocaleDateString(undefined, { weekday: 'long' })
export const newPlayer = (name: string): RosterPlayer => ({ id: `p${randomId(10)}`, name, handicap: 0 })
export const toPlayer = (r: RosterPlayer): Player => ({ id: r.id, name: r.name, handicap: r.handicap, status: 'active', ...(r.division ? { division: r.division } : {}) })

/** Check-in list with an add box that accepts several names at once. */
export function PlayerPicker({ picked, onChange, exclude = [] }: { picked: string[]; onChange: (ids: string[]) => void; exclude?: string[] }) {
  const { roster } = useLibrary()
  const [text, setText] = useState('')
  const list = roster.filter((p) => !p.archived && !exclude.includes(p.id))
  const add = () => {
    const names = text.split(/[,\n]/).map((n) => n.trim().slice(0, 40)).filter(Boolean)
    const fresh: RosterPlayer[] = []
    const ids: string[] = []
    for (const n of names) {
      const known = [...roster, ...fresh].find((p) => p.name.toLowerCase() === n.toLowerCase())
      const p = known ?? newPlayer(n)
      if (!known) fresh.push(p)
      if (known?.archived) fresh.push({ ...known, archived: false })
      if (!exclude.includes(p.id)) ids.push(p.id)
    }
    if (fresh.length) savePlayers(fresh).catch(() => say('Couldn’t save the roster.'))
    onChange([...new Set([...picked, ...ids])])
    setText('')
  }
  return (
    <>
      <form className="add-row" onSubmit={(e) => { e.preventDefault(); add() }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a name" aria-label="Add a player by name" autoCapitalize="words" autoComplete="off" enterKeyHint="done" />
        <button className="btn" disabled={!text.trim()}>Add</button>
      </form>
      {list.length > 0 && (
        <div className="chips" role="group" aria-label="Who’s here">
          {list.map((p) => {
            const on = picked.includes(p.id)
            return <button key={p.id} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => onChange(on ? picked.filter((x) => x !== p.id) : [...picked, p.id])}>{p.name}</button>
          })}
        </div>
      )}
    </>
  )
}

const MATCHUPS: [Matchups, string][] = [['pairs', 'One round of pairs'], ['everyone', 'Everyone plays everyone'], ['pools', 'Pools'], ['single', 'Single elimination'], ['double', 'Double elimination']]

export function Create({ route }: { route: Route }) {
  const lib = useLibrary()
  const id = route.parts[1] ?? ''
  const as = route.query.get('as')
  const kind: EventMeta['kind'] = as === 'casual' || as === 'tournament' ? as : 'league'
  const found = lib.formats.find((f) => f.id === id) ?? findPreset(id)
  const [config, setConfig] = useState<EventConfig | undefined>(found)
  const [name, setName] = useState(() => (kind === 'league' ? `${weekday()} league` : kind === 'tournament' ? 'Putting tournament' : (found?.name ?? 'Game')))
  const [date, setDate] = useState(today)
  const [picked, setPicked] = useState<string[]>([])
  const [opts, setOpts] = useState<SetupOptions>(() => ({ ...DEFAULT_SETUP, order: kind === 'casual' ? 'listed' : 'random', matchups: kind === 'tournament' ? 'single' : 'pairs', perCard: found && !isFieldContest(found.contest) ? 6 : 4 }))
  const [seasonId, setSeasonId] = useState(() => (kind === 'league' ? (lib.seasons[0]?.id ?? '') : ''))
  const [live, setLive] = useState(CLOUD || kind !== 'casual')
  const [scorer, setScorer] = useState(lib.settings.scorerName)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [formatName, setFormatName] = useState('')

  const players = useMemo(() => picked.flatMap((p) => lib.roster.find((r) => r.id === p) ?? []).map(toPlayer), [picked, lib.roster])
  if (!config) return <main className="page"><Header title="Format not found" parent="/" /><p>It may have been deleted on this phone.</p></main>
  const here = `/new/${encodeURIComponent(id)}?as=${kind}`

  if (route.query.get('edit')) {
    return (
      <FormatEditor
        initial={config} title="Rules" saveLabel="Use these rules" onClose={here}
        onSave={(c) => {
          setConfig(JSON.stringify(c) === JSON.stringify(found) ? c : { ...c, id: c.id.startsWith('custom-') ? c.id : `custom-${randomId(8)}` })
          back(here)
        }}
      />
    )
  }

  const h2h = isBracketable(config.contest)
  const set = (patch: Partial<SetupOptions>) => setOpts((o) => ({ ...o, ...patch }))
  const { problems } = buildSetup(config, players, opts, () => 'x', () => 0)
  const custom = config.id.startsWith('custom-')
  const enough = players.length >= (isFieldContest(config.contest) ? 1 : 2)

  const start = async () => {
    setBusy(true)
    try {
      if (scorer.trim() !== lib.settings.scorerName) await saveSettings({ scorerName: scorer.trim().slice(0, 40) })
      const season = lib.seasons.find((s) => s.id === seasonId)
      const { bodies } = buildSetup(config, players, opts, () => randomId(8), Math.random)
      const eventId = await startEvent({ name: name.trim() || config.name, date, kind, ...(season ? { season } : {}) }, config, live, bodies)
      const cards = bodies.filter((b) => b.t === 'card')
      const only = cards.length === 1 && cards[0]?.t === 'card' ? cards[0].card.id : null
      go(`/e/${eventId}`, true)
      // Pushed on top, so Back from the scorecard lands on the event.
      if (only) go(`/e/${eventId}/score/${only}`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Couldn’t start the event.')
      setBusy(false)
    }
  }

  return (
    <main className="page">
      <Header title={config.name} parent="/" />
      <div className="rules-summary">
        {describeRules(config).map((r) => <p key={r}>{r}</p>)}
        <p className="hint">Play it your way: Change rules lets you set the distances, putts, points and more.</p>
        <div className="actions">
          <button className="btn small" onClick={() => go(`${here}&edit=1`)}>Change rules</button>
          {custom && !lib.formats.some((f) => JSON.stringify(f) === JSON.stringify(config)) && <button className="btn small" onClick={() => { setFormatName(config.name === found?.name ? `${config.name} (house rules)` : config.name); setSaving(true) }}>Save for next time</button>}
          {custom && <button className="btn small" onClick={() => attempt(formatLink(config).then((l) => shareLink(config.name, l)))}>Share rules</button>}
          {lib.formats.some((f) => f.id === id) && <button className="btn small quiet" onClick={() => setDeleting(true)}>Delete</button>}
        </div>
      </div>

      <section aria-labelledby="c-who">
        <h2 id="c-who">Who’s here{players.length ? <span className="count"> {players.length}</span> : ''}</h2>
        <PlayerPicker picked={picked} onChange={setPicked} />
      </section>

      <section aria-labelledby="c-cards">
        <h2 id="c-cards">{h2h ? 'Matches' : 'Cards'}</h2>
        {h2h ? (
          <>
            <Field label="Play"><select value={opts.matchups} onChange={(e) => set({ matchups: e.target.value as Matchups })}>{MATCHUPS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>
            {opts.matchups === 'pools' && <Stepper label="Pools" value={opts.pools} min={2} max={8} onChange={(pools) => set({ pools })} />}
          </>
        ) : <Stepper label={config.sides.size > 1 ? 'Most teams on a card' : 'Most players on a card'} value={opts.perCard} min={1} max={12} onChange={(perCard) => set({ perCard })} />}
        {config.sides.size > 1 && <Choice label="Teams" value={opts.teams} options={[['random', 'Random draw'], ['seeded', 'Balanced by handicap'], ['listed', 'In order picked']]} onChange={(teams) => set({ teams })} />}
        <Choice label={h2h ? 'Seeding' : 'Order'} value={opts.order} options={[['random', 'Shuffle'], ['listed', 'In order picked']]} onChange={(order) => set({ order })} />
        {canSpread(config) && <Toggle label="Shotgun start" hint={`Each card starts at a different ${config.structure.unitName}.`} checked={opts.spread} onChange={(spread) => set({ spread })} />}
      </section>

      <section aria-labelledby="c-event">
        <h2 id="c-event">Event</h2>
        <Field label="Event name"><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value || today())} /></Field>
        {kind !== 'casual' && lib.seasons.length > 0 && <Field label="Season"><select value={seasonId} onChange={(e) => setSeasonId(e.target.value)}><option value="">Not part of a season</option>{lib.seasons.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
        <Field label="Scoring as" hint="Shown next to the scores you enter."><input value={scorer} maxLength={40} autoComplete="name" onChange={(e) => setScorer(e.target.value)} /></Field>
        <Toggle label={CLOUD ? 'Save online and share live' : 'Score on more than one phone'} hint={CLOUD ? 'Others can score with you or watch with a link. Turn it off to keep this on your phone only.' : 'Phones connect directly. A public service introduces them; it never sees the scores.'} checked={live} onChange={setLive} />
      </section>

      <div className="dock">
        {enough && problems.length > 0 && <p className="alert" role="status">{problems[0]}</p>}
        <button className="btn primary big" disabled={busy || !enough} onClick={() => void start()}>{busy ? 'Starting…' : enough ? `Start with ${players.length}` : isFieldContest(config.contest) ? 'Add a player to start' : 'Add two players to start'}</button>
      </div>

      {deleting && (
        <Sheet title={`Delete ${found?.name ?? config.name}?`} onClose={() => setDeleting(false)}>
          <p>It comes off your home screen. Events that used it keep their rules and scores.</p>
          <button className="btn danger big" onClick={() => { go('/', true); attempt(removeFormat(id), 'Deleted') }}>Delete rules</button>
        </Sheet>
      )}
      {saving && (
        <Sheet title="Save these rules" onClose={() => setSaving(false)}>
          <form onSubmit={(e) => { e.preventDefault(); const c = { ...config, name: formatName.trim() || config.name }; saveFormat(c).then(() => { setConfig(c); setSaving(false); say('Saved. It’s on the home screen under Your house rules.') }, () => say('Couldn’t save.')) }}>
            <Field label="Name"><input value={formatName} maxLength={60} onChange={(e) => setFormatName(e.target.value)} /></Field>
            <button className="btn primary big">Save</button>
          </form>
        </Sheet>
      )}
    </main>
  )
}
