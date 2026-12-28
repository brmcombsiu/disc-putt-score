import { APP_NAME, CLOUD, MAIN_SITE, PRACTICE_APP, VERSION } from '../config/site'
import type { EventConfig } from '../engine'
import { FEATURED, MORE, PARTY } from '../presets'
import type { EventRecord } from '../store/db'
import { currentSeason, useLibrary } from '../store/library'
import { Icon } from './components'
import { go } from './router'

export const showDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return y && m && d ? new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : ''
}

function FormatRow({ c, from }: { c: EventConfig; from: string }) {
  return (
    <button className="format-row" onClick={() => go(`/new/${encodeURIComponent(c.id)}?as=${from}`)}>
      <span className="grow"><strong>{c.name}</strong><span>{c.summary}</span></span>
      <Icon name="next" size={20} />
    </button>
  )
}

export function EventRow({ e, hero }: { e: EventRecord; hero?: boolean }) {
  return (
    <button className={`format-row ${hero ? 'hero' : ''}`} onClick={() => go(`/e/${e.id}`)}>
      <span className="grow"><strong>{e.name}</strong><span>{[showDate(e.date), e.format].filter(Boolean).join(', ')}</span></span>
      <span className={`tag ${e.finalized ? '' : 'live'}`}>{e.finalized ? 'Final' : 'Open'}</span>
    </button>
  )
}

/** Up front for newcomers, at the bottom once they've scored something. */
function Intro() {
  const { events } = useLibrary()
  return (
    <section className="intro" aria-label="About this app">
      {!events.length && <p>Free scoring for disc golf putting leagues, party games and tournaments. Works on one phone or many, even with no signal.</p>}
      <details open={!events.length}>
        <summary>How to get started</summary>
        <ol>
          <li>{events.length ? 'Pick a game above.' : 'Pick a game below.'}</li>
          <li>Add who’s playing, then tap Start.</li>
          <li>Tap Make or Miss for each putt. Standings update as you go.</li>
        </ol>
        <p className="hint">To score together or let people watch, open Share in your event. Got a code from someone? Tap Join.</p>
      </details>
    </section>
  )
}

export function Home() {
  const { events, formats, seasons, error, account, claims } = useLibrary()
  const open = events.filter((e) => !e.finalized)
  const season = currentSeason({ seasons, events })
  const last = events.filter((e) => e.kind === 'league' && e.scorerCode && !e.needsLog).sort((a, b) => b.date.localeCompare(a.date))[0]
  const club = (
    <section aria-labelledby="h-club">
      <h2 id="h-club">Your league</h2>
      <div className="tiles">
        <button className="format-row" onClick={() => go(season ? `/season/${season.id}` : '/season')}><span className="grow"><strong>Season standings</strong><span>{season ? season.name : 'Points across nights'}</span></span></button>
        <button className="format-row" onClick={() => go('/players')}><span className="grow"><strong>Players</strong><span>Roster and divisions</span></span></button>
        {CLOUD && <button className="format-row" onClick={() => go('/account')}><span className="grow"><strong>{account?.name || 'You'}</strong><span>{claims.length ? 'Stats and alerts' : 'Stats and backup'}</span></span></button>}
        {events.length > 0 && <button className="format-row" onClick={() => go('/events')}><span className="grow"><strong>All events</strong><span>{events.length} on this phone</span></span></button>}
        <button className="format-row" onClick={() => go('/settings')}><span className="grow"><strong>Settings</strong><span>{CLOUD ? 'Name, sound, files' : 'Name, sound, backups'}</span></span></button>
      </div>
    </section>
  )
  return (
    <main className="page home">
      <header className="masthead">
        <h1 tabIndex={-1}>{APP_NAME}</h1>
        <div className="actions">
          {(CLOUD ? !account : MAIN_SITE) && <button className="btn small quiet" onClick={() => go('/account')}>Sign in</button>}
          <button className="btn small" onClick={() => go('/join')}>Join</button>
        </div>
      </header>
      {error && <p className="alert" role="alert">{error}</p>}
      {CLOUD && account?.expired && <button className="alert as-button" onClick={() => go('/account')}>You’ve been signed out, so changes aren’t backing up. <u>Sign in</u></button>}

      {!events.length && <Intro />}

      {open.length > 0 && (
        <section aria-labelledby="h-open">
          <h2 id="h-open">Pick up where you left off</h2>
          <div className="list">{open.slice(0, 3).map((e, i) => <EventRow key={e.id} e={e} hero={!i} />)}</div>
        </section>
      )}

      {last && (
        <section aria-labelledby="h-again">
          <h2 id="h-again">{open.length ? 'Next league night' : 'Start tonight’s league'}</h2>
          <button className={`format-row ${open.length ? '' : 'hero'}`} onClick={() => go(`/new/again?as=league&from=${last.id}`)}><span className="grow"><strong>Repeat {last.name}</strong><span>Same players, rules and cards as {showDate(last.date)}.</span></span><Icon name="next" size={20} /></button>
        </section>
      )}
      {events.length > 0 && club}

      <section aria-labelledby="h-start">
        <h2 id="h-start">{last ? 'Or start something new' : 'Start tonight’s league'}</h2>
        <div className="featured">
          {FEATURED.map((c, i) => (
            <button key={c.id} className={`feature f${i} ${!i && !last && !open.length ? 'hero' : ''}`} onClick={() => go(`/new/${c.id}?as=league`)}>
              <strong>{c.name}</strong><span>{c.summary}</span>
            </button>
          ))}
        </div>
        <p className="hint">Every game here is customizable. Pick one, then tap Change rules to set distances, putts and points.</p>
      </section>

      {formats.length > 0 && (
        <section aria-labelledby="h-mine">
          <h2 id="h-mine">Your house rules</h2>
          <div className="list group">{formats.map((c) => <FormatRow key={c.id} c={c} from="league" />)}</div>
        </section>
      )}

      {!events.length && club}

      <section aria-labelledby="h-more">
        <h2 id="h-more">Doubles, match play and more</h2>
        <div className="list group">
          {MORE.map((c) => <FormatRow key={c.id} c={c} from="league" />)}
          <button className="format-row" onClick={() => go('/new/race?as=tournament')}><span className="grow"><strong>Bracket tournament</strong><span>Pools or straight elimination, single or double.</span></span><Icon name="next" size={20} /></button>
        </div>
      </section>
      <section aria-labelledby="h-party">
        <h2 id="h-party">Party games</h2>
        <div className="list group">{PARTY.map((c) => <FormatRow key={c.id} c={c} from="casual" />)}</div>
      </section>
      {PRACTICE_APP && (
        <a className="format-row" href={PRACTICE_APP.url} target="_blank" rel="noopener"><span className="grow"><strong>{PRACTICE_APP.name}</strong><span>{PRACTICE_APP.blurb}. Opens a separate app.</span></span><Icon name="out" size={20} /></a>
      )}
      {events.length > 0 && <Intro />}
      <p className="hint version">Version {VERSION}</p>
    </main>
  )
}
