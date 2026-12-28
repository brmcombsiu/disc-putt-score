import { Suspense, use, useEffect, useState, type ReactNode } from 'react'
import { APP_NAME, CLOUD, PRACTICE_APP, VERSION } from '../config/site'
import { saveFormat, saveSettings, useLibrary } from '../store/library'
import { joinEvent } from '../store/live'
import { parseCode, randomId } from '../sync/codes'
import { backupFile, importFile, readFormat, readResults, shareFile, type ResultsCard } from '../sync/share'
import { attempt, Choice, Field, Header, Icon, say, Toggle } from './components'
import { askFor } from './Play'
import { today } from './Create'
import { describeRules } from './describe'
import { showDate } from './Home'
import { checkForUpdate, useOfflineState } from './offline'
import { go, type Route } from './router'

export function Join({ route }: { route: Route }) {
  const { settings, claims } = useLibrary()
  const [playing, setPlaying] = useState(true)
  const [code, setCode] = useState(route.query.get('c') ?? '')
  const [name, setName] = useState(settings.scorerName)
  const [busy, setBusy] = useState(false)
  // A pasted invite link works too.
  const watch = /\/l(?:ive)?\/([0-9A-Za-z]{12})/.exec(code)?.[1]
  const parsed = parseCode(watch ? `V${watch}` : (code.split('c=').pop() ?? ''))
  const submit = async () => {
    if (!parsed) return
    setBusy(true)
    try {
      if (name.trim() !== settings.scorerName) await saveSettings({ scorerName: name.trim() })
      go(`/e/${await joinEvent(parsed.role, parsed.code, playing ? askFor(name, claims) : undefined)}`, true)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Couldn’t join.')
      setBusy(false)
    }
  }
  return (
    <main className="page">
      <Header title="Join an event" parent="/" />
      <form onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <Field label="Event code" hint="Starts with S to score or V to watch. Or point your camera at the QR code."><input className="code-input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="V-0000-0000-0000" autoCapitalize="characters" autoComplete="off" spellCheck={false} /></Field>
        <Field label="Your name" hint={parsed?.role === 'S' ? 'Shown next to the scores you enter.' : 'Shown to the scorer while you’re connected.'}><input value={name} maxLength={40} autoComplete="name" onChange={(e) => setName(e.target.value)} /></Field>
        <Toggle label="I’m playing" hint="Sends your name to the scorer, who adds you to the event." checked={playing} onChange={setPlaying} />
        {code.trim().length > 14 && !parsed && <p className="alert" role="alert">That code isn’t complete. It has a letter and 12 more characters.</p>}
        <button className="btn primary big" disabled={!parsed || busy || (playing && !name.trim())}>{busy ? 'Joining…' : parsed && playing && !name.trim() ? 'Enter your name to play' : parsed?.role === 'S' ? 'Join to score' : 'Join to watch'}</button>
      </form>
      {!CLOUD && <p className="hint">Joining connects your phone directly to the others in this event. A public service introduces them; it never sees the scores.</p>}
    </main>
  )
}

/** A shared live link: no form, straight to the board. */
export function Live({ route }: { route: Route }) {
  const code = parseCode(`V${route.parts[1] ?? ''}`)?.code
  const card = route.query.get('card')
  const [error, setError] = useState('')
  useEffect(() => {
    if (code) joinEvent('V', code).then((id) => go(card ? `/e/${id}/score/${encodeURIComponent(card)}` : `/e/${id}/board`, true), (e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [code, card])
  return <main className="page"><Header title="Live scores" parent="/" />{!code || error ? <p>{error || 'This link is incomplete. Ask for it again.'}</p> : <p className="loading">Opening…</p>}</main>
}

const saveBackup = () => attempt(backupFile().then((f) => shareFile(`disc-putt-score-backup-${today()}.json`, JSON.stringify(f), 'application/json')))

/** This version has no accounts, so signing in means moving to the one that does. */
export function SignInElsewhere({ site }: { site: string }) {
  const { events, roster, seasons, formats } = useLibrary()
  const open = <a className="btn primary big" href={site} target="_blank" rel="noopener">Open the main app<Icon name="out" size={20} /></a>
  return (
    <main className="page">
      <Header title="Sign in" parent="/" />
      <p>Google sign-in, backup and player stats are in the main app. It looks the same, but it’s at its own address.</p>
      {events.length + roster.length + seasons.length + formats.length === 0 ? open : (
        <>
          <section aria-labelledby="m-save">
            <h2 id="m-save">1. Save what’s on this phone</h2>
            <p>Your events, players and seasons don’t move by themselves. Save them as a file first.</p>
            <button className="btn big" onClick={saveBackup}>Save my file</button>
            <p className="hint">The file includes scorer codes. Keep it private.</p>
          </section>
          <section aria-labelledby="m-open">
            <h2 id="m-open">2. Open it in the main app</h2>
            <p>There, go to Settings, tap Open a file and pick the one you saved. Then go back and tap Sign in.</p>
            {open}
          </section>
        </>
      )}
      <p className="hint">Add the main app to your home screen, and use that one from now on.</p>
    </main>
  )
}

export function Settings() {
  const { settings, events } = useLibrary()
  const offline = useOfflineState()
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  const set = (patch: Partial<typeof settings>) => attempt(saveSettings(patch))
  const open = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      const r = await importFile(await file.text())
      say(r.rejected ? `Opened. ${r.rejected} damaged or altered ${r.rejected === 1 ? 'entry was' : 'entries were'} left out.` : r.entries ? `Added ${r.entries} new ${r.entries === 1 ? 'entry' : 'entries'}.` : 'Opened. Nothing new in that file.')
      if (r.events === 1 && r.firstId) go(`/e/${r.firstId}`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Couldn’t open that file.')
    }
    setBusy(false)
  }
  return (
    <main className="page">
      <Header title="Settings" parent="/" />
      <Field label="Your name" hint="Shown next to scores you enter."><input defaultValue={settings.scorerName} maxLength={40} autoComplete="name" onBlur={(e) => set({ scorerName: e.target.value.trim() })} /></Field>
      <section aria-labelledby="s-score">
        <h2 id="s-score">Scoring</h2>
        <Choice label="Make button on the" value={settings.buttonSide} options={[['left', 'Left'], ['right', 'Right']]} onChange={(buttonSide) => set({ buttonSide })} />
        <Toggle label="Sounds" checked={settings.sound} onChange={(sound) => set({ sound })} />
        <Toggle label="Vibration" hint="Not available on iPhone." checked={settings.haptics} onChange={(haptics) => set({ haptics })} />
        <Toggle label="Keep the screen on while scoring" checked={settings.keepAwake} onChange={(keepAwake) => set({ keepAwake })} />
        <Choice label="Look" value={settings.theme} options={[['auto', 'Match phone'], ['dark', 'Dark'], ['light', 'Light']]} onChange={(theme) => set({ theme })} />
      </section>
      <section aria-labelledby="s-data">
        <h2 id="s-data">Files and backup</h2>
        <p>{CLOUD ? 'Events shared live are saved online. Sign in to get them back on a new phone, or keep your own copy as a file.' : 'Scores live on this phone. Browsers can clear them if you don’t visit for a while, so keep a backup of anything that matters.'}</p>
        <div className="actions">
          <label className={`btn ${busy ? 'off' : ''}`}>{busy ? 'Opening…' : 'Open a file'}<input type="file" accept=".json,application/json" className="sr" disabled={busy} onChange={(e) => { void open(e.target.files?.[0]); e.target.value = '' }} /></label>
          <button className="btn" onClick={saveBackup}>Back up {events.length || ''} {events.length === 1 ? 'event' : 'events'}</button>
        </div>
        <p className="hint">Backups include scorer codes. Keep them private.</p>
      </section>
      <section aria-labelledby="s-off">
        <h2 id="s-off">Offline</h2>
        <p role="status">{{ ready: 'Ready to use with no signal.', checking: 'Checking offline files…', partial: 'Some offline files are missing. Stay online for a moment to restore them.', unsupported: 'This browser can’t store the app for offline use.' }[offline]}</p>
      </section>
      {PRACTICE_APP && <section aria-labelledby="s-more"><h2 id="s-more">Practice</h2><a className="format-row" href={PRACTICE_APP.url} target="_blank" rel="noopener"><span className="grow"><strong>{PRACTICE_APP.name}</strong><span>{PRACTICE_APP.blurb}. Opens a separate app.</span></span><Icon name="out" size={20} /></a></section>}
      {!CLOUD && <details>
        <summary>Connection, advanced</summary>
        <p className="hint">Some mobile networks block direct links between phones. A TURN server you pay for or run can relay the encrypted traffic. Set the same one on each phone that has trouble.</p>
        <Field label="TURN server"><input defaultValue={settings.turnUrl} placeholder="turn:example.com:3478" autoCapitalize="none" onBlur={(e) => set({ turnUrl: e.target.value.trim() })} /></Field>
        <div className="grid"><Field label="Username"><input defaultValue={settings.turnUser} autoCapitalize="none" autoComplete="off" onBlur={(e) => set({ turnUser: e.target.value.trim() })} /></Field><Field label="Password"><input type="password" defaultValue={settings.turnPass} autoComplete="off" onBlur={(e) => set({ turnPass: e.target.value })} /></Field></div>
        <Field label="Introduction relays" hint="Leave empty for the built-in list. Every phone must use the same ones."><input defaultValue={settings.relays} placeholder="wss://relay.example.com" autoCapitalize="none" onBlur={(e) => set({ relays: e.target.value.trim() })} /></Field>
      </details>}
      <div className="version-row">
        <p className="hint version">{APP_NAME} version {VERSION}</p>
        {offline !== 'unsupported' && <button className="btn small" disabled={busy || checking} onClick={() => { setChecking(true); void checkForUpdate().then((text) => { if (text) say(text) }).finally(() => setChecking(false)) }}>{checking ? 'Checking…' : 'Check for updates'}</button>}
      </div>
    </main>
  )
}

const Loading = ({ children }: { children: ReactNode }) => <Suspense fallback={<main className="page"><p className="loading">Opening…</p></main>}>{children}</Suspense>

export function ResultsPage({ data }: { data: string }) {
  const [promise] = useState(() => readResults(data))
  return <Loading><Results promise={promise} /></Loading>
}
function Results({ promise }: { promise: Promise<ResultsCard | null> }) {
  const c = use(promise)
  if (!c) return <main className="page"><Header title="Results" parent="/" /><p>This link is incomplete. Ask for it again.</p></main>
  return (
    <main className="page">
      <Header title={c.name} sub={[showDate(c.date), c.format, c.final ? 'Final' : 'In progress'].filter(Boolean).join(', ')} parent="/" />
      <ol className="standings">{c.rows.map(([place, name, score], i) => <li key={i} className={place === '1' ? 'lead' : ''}><div><span className="place">{place}</span><span className="who"><span>{name}</span></span><span className="total">{score}</span></div></li>)}</ol>
      {c.more > 0 && <p className="hint">And {c.more} more.</p>}
      <p className="hint">A snapshot from when the link was made. It doesn’t update.</p>
      <button className="btn" onClick={() => go('/')}>Open {APP_NAME}</button>
    </main>
  )
}

export function FormatPage({ data }: { data: string }) {
  const [promise] = useState(() => readFormat(data))
  return <Loading><SharedFormat promise={promise} /></Loading>
}
function SharedFormat({ promise }: { promise: ReturnType<typeof readFormat> }) {
  const c = use(promise)
  if (!c) return <main className="page"><Header title="Format" parent="/" /><p>This link is incomplete, or it was made by a newer version.</p></main>
  return (
    <main className="page">
      <Header title={c.name} parent="/" />
      <div className="rules-summary">{describeRules(c).map((r) => <p key={r}>{r}</p>)}</div>
      <button className="btn primary big" onClick={() => { const mine = { ...c, id: `custom-${randomId(8)}` }; attempt(saveFormat(mine).then(() => go(`/new/${mine.id}?as=league`, true)), 'Saved to your house rules.') }}>Save to my house rules</button>
    </main>
  )
}
