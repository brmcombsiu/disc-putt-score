import { useEffect, useState } from 'react'
import { cloudConfig, deleteAccount, myResults, refreshAccount, signIn, signOut, syncAccount } from '../cloud/account'
import { pushSupport, refreshPush, turnOff, turnOn } from '../cloud/push'
import type { PlayerResult } from '../cloud/types'
import { NS } from '../config/site'
import { needsBackup } from '../store/backup'
import { removeClaim, saveClaim, useLibrary } from '../store/library'
import type { Projection } from '../engine'
import { attempt, Header, Icon, say, Sheet, Toggle } from './components'
import { showDate } from './Home'
import { go, type Route } from './router'

const GOOGLE = <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" /><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" /><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" /><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" /></svg>

const ERRORS: Record<string, string> = {
  cancelled: 'Sign-in was cancelled. Nothing changed.',
  failed: 'Sign-in didn’t finish. Try again.',
  secret: 'This site’s sign-in key was refused. Whoever runs the site needs to enter the client secret again.',
  address: 'This site’s web address isn’t on the sign-in provider’s list. Whoever runs the site needs to add it.',
  expired: 'That sign-in took too long or was already used. Try again.',
  session: 'This browser lost track of the sign-in. Try again, and finish in the same window you started in.',
  taken: 'That sign-in already belongs to another account here. Sign out first to use it.',
  unavailable: 'That sign-in isn’t set up on this site.',
}

export function You({ route }: { route: Route }) {
  const { account, claims, settings, events, roster: everyone } = useLibrary()
  const roster = everyone.filter((r) => !r.archived)
  const [providers, setProviders] = useState<{ id: string; name: string }[] | null>(null)
  const [offline, setOffline] = useState('')
  const [busy, setBusy] = useState(route.query.has('ok'))
  const [sheet, setSheet] = useState<'' | 'out' | 'delete' | 'claim'>('')
  const error = ERRORS[route.query.get('error') ?? '']
  const back = route.query.has('ok')
  useEffect(() => { cloudConfig().then((c) => setProviders(c.providers), (e: unknown) => setOffline(e instanceof Error ? e.message : '')) }, [])
  useEffect(() => {
    if (!back) return
    // They may have moved on by the time this finishes; don't pull them back.
    let left = false
    refreshAccount().then((p) => { if (p) say(`Signed in as ${p.name}.`) }, (e: unknown) => say(e instanceof Error ? e.message : 'Couldn’t finish signing in.')).finally(() => { if (!left) { setBusy(false); go('/account', true) } })
    return () => { left = true }
  }, [back])

  const signedIn = account && !account.expired
  const waiting = events.filter(needsBackup).length
  const here = [[events.filter((e) => e.live).length, 'event'], [roster.length, 'player']].filter(([n]) => n).map(([n, w]) => `${n} ${w}${n === 1 ? '' : 's'}`).join(' and ')
  const buttons = (link: boolean, skip: string[] = []) => providers?.filter((p) => !skip.includes(p.id)).map((p) => (
    <button key={p.id} className={`btn big signin ${p.id}`} onClick={() => signIn(p.id, link)}>{p.id === 'google' && GOOGLE}{link ? `Add ${p.name}` : `Continue with ${p.name}`}</button>
  ))
  const run = (p: Promise<unknown>, done: string) => { setBusy(true); p.then(() => { setSheet(''); say(done) }, (e: unknown) => say(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false)) }

  return (
    <main className="page">
      <Header title={account?.name || 'You'} sub={account?.email} parent="/" />
      {error && <p className="alert" role="alert">{error}</p>}
      {busy && !sheet && <p className="loading" role="status">Signing in…</p>}
      {!signedIn && !busy && (
        <section aria-labelledby="y-in">
          <h2 id="y-in">{account ? 'Sign in again' : 'Sign in'}</h2>
          <p>Open your league on any phone, and never lose a season to a lost one. Scoring works without an account.</p>
          {offline ? <p className="hint">{offline}</p> : providers === null ? <p className="loading">Loading…</p> : providers.length ? <div className="list">{buttons(false)}</div> : <p className="note">Sign-in isn’t set up on this site yet.</p>}
          {here && !!providers?.length && !account && <p className="hint">The {here} on this phone will join your account, along with your seasons and scorer codes.</p>}
        </section>
      )}
      {signedIn && !busy && <p role="status">{waiting ? `Backing up. ${waiting} ${waiting === 1 ? 'event' : 'events'} to go.` : 'Backed up. Sign in on another phone to pick up where you left off.'}</p>}

      <section aria-labelledby="y-stats">
        <h2 id="y-stats">Your putting</h2>
        {claims.length ? <MyStats key={claims.map((c) => c.id).join()} ids={claims.map((c) => c.id)} /> : <p>Tell the app which player you are, and every final result adds up here.</p>}
        <div className="actions">
          {claims.map((c) => <button key={c.id} className="chip on" onClick={() => attempt(removeClaim(c.id), `${c.name} is no longer you.`)}>{c.name}<span className="sr">, remove</span> ✕</button>)}
          {roster.some((r) => !claims.some((c) => c.id === r.id)) && <button className="btn small" onClick={() => setSheet('claim')}>{claims.length ? 'Add another name' : 'Pick your name'}</button>}
        </div>
        {!claims.length && <p className="hint">Not on this phone’s roster? Open an event, tap your name on the board, then “This is me”.</p>}
      </section>

      {claims.length > 0 && <Notifications on={settings.notify} claims={claims.map((c) => c.id)} />}

      {signedIn && (
        <section aria-labelledby="y-acct">
          <h2 id="y-acct">Account</h2>
          {buttons(true, account.providers)}
          <div className="actions">
            <button className="btn" onClick={() => attempt(syncAccount(), 'Up to date')}>Sync now</button>
            <button className="btn" onClick={() => setSheet('out')}>Sign out</button>
            <button className="btn quiet danger" onClick={() => setSheet('delete')}>Delete account</button>
          </div>
        </section>
      )}

      {sheet === 'claim' && (
        <Sheet title="Which one is you?" onClose={() => setSheet('')}>
          <div className="list group">{roster.filter((r) => !claims.some((c) => c.id === r.id)).map((r) => <button key={r.id} className="format-row slim" onClick={() => { claim(r.id, r.name); setSheet('') }}><strong>{r.name}</strong></button>)}</div>
        </Sheet>
      )}
      {sheet === 'out' && (
        <Sheet title="Sign out" onClose={() => setSheet('')}>
          <p>Your account keeps everything that’s backed up.</p>
          <button className="btn primary big" disabled={busy} onClick={() => run(signOut(false), 'Signed out. Your league is still on this phone.')}>Sign out, keep it on this phone</button>
          <button className="btn big" disabled={busy} onClick={() => run(signOut(true), 'Signed out and cleared.')}>Sign out and clear this phone</button>
          <p className="hint">Clear it on a borrowed or shared phone.</p>
        </Sheet>
      )}
      {sheet === 'delete' && (
        <Sheet title="Delete your account?" onClose={() => setSheet('')}>
          <p>This erases your profile, roster, seasons and saved scorer codes from the server. Events on this phone stay here.</p>
          <p>Events other people joined stay online. To remove one, open it and use Manage first.</p>
          <button className="btn danger big" disabled={busy} onClick={() => run(deleteAccount(), 'Account deleted.')}>Delete account</button>
        </Sheet>
      )}
    </main>
  )
}

export function claim(id: string, name: string, event?: string): void {
  attempt(saveClaim({ id, name }).then(() => refreshPush(event).catch(() => undefined)), `Got it, you’re ${name}.`)
}

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '–')

function MyStats({ ids }: { ids: string[] }) {
  const [rows, setRows] = useState<PlayerResult[] | string>('')
  useEffect(() => {
    let stale = false
    myResults(ids).then((r) => { if (!stale) setRows(r.sort((a, b) => b.date.localeCompare(a.date))) }, (e: unknown) => { if (!stale) setRows(e instanceof Error ? e.message : String(e)) })
    return () => { stale = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- remounted by key when the players change
  }, [])
  if (typeof rows === 'string') return <p className="loading" role="status">{rows || 'Adding it up…'}</p>
  if (!rows.length) return <p className="empty">Nothing final yet. Your stats start with the next event that’s made final.</p>
  const sum = (f: (r: PlayerResult) => number) => rows.reduce((n, r) => n + f(r), 0)
  const feet = new Map<number, { makes: number; thrown: number }>()
  for (const r of rows) for (const [ft, x] of Object.entries(r.stats.byDistance)) { const t = feet.get(Number(ft)) ?? { makes: 0, thrown: 0 }; feet.set(Number(ft), { makes: t.makes + x.makes, thrown: t.thrown + x.thrown }) }
  return (
    <>
      <dl className="stats">
        <div><dt>Made</dt><dd>{pct(sum((r) => r.stats.makes), sum((r) => r.stats.thrown))}</dd></div>
        <div><dt>First putt</dt><dd>{pct(sum((r) => r.stats.firstMakes), sum((r) => r.stats.firstThrown))}</dd></div>
        <div><dt>Best run</dt><dd>{Math.max(...rows.map((r) => r.stats.bestStreak))}</dd></div>
        <div><dt>Wins</dt><dd>{rows.filter((r) => r.place === 1 && r.of > 1).length}</dd></div>
      </dl>
      {feet.size > 1 && <ul className="payouts" aria-label="By distance">{[...feet].sort((a, b) => a[0] - b[0]).map(([ft, x]) => <li key={ft}><span className="grow">{ft} ft</span><span className="hint">{x.makes}/{x.thrown}</span><strong>{pct(x.makes, x.thrown)}</strong></li>)}</ul>}
      <h3>Results</h3>
      <div className="list">{rows.slice(0, 50).map((r) => <button key={`${r.eventId}${r.playerId}`} className="format-row" onClick={() => go(`/live/${r.eventId}`)}><span className="grow"><strong>{r.name}</strong><span>{[showDate(r.date), r.format, `${r.stats.makes}/${r.stats.thrown} made`].filter(Boolean).join(', ')}</span></span><span className="tag">{r.tied ? 'T' : ''}{r.place} of {r.of}</span></button>)}</div>
    </>
  )
}

const WHY = { install: 'On iPhone, add this app to your home screen first: tap Share, then Add to Home Screen. Then open it from there.', blocked: 'Notifications are blocked for this site. Allow them in your browser or phone settings.', none: 'This browser doesn’t support notifications.' } as const

function Notifications({ on, claims }: { on: boolean; claims: string[] }) {
  const support = pushSupport()
  return (
    <section aria-labelledby="y-note">
      <h2 id="y-note">Notifications</h2>
      {support === 'ok'
        ? <Toggle label="Tell me when I’m up" hint="Also when your card or match is ready, and when results are final. For every event you’re in." checked={on} onChange={(v) => attempt(v ? turnOn(claims) : turnOff(), v ? 'Notifications are on for this phone.' : 'Notifications are off.')} />
        : <p className="hint">{WHY[support]}</p>}
    </section>
  )
}

const followKey = (id: string) => `${NS}:follow:${id}`
const followed = (id: string) => { try { return localStorage.getItem(followKey(id)) !== null } catch { return false } }

/** One tap from an event to being told when it's your turn. */
export function Follow({ p, eventId }: { p: Projection; eventId: string }) {
  const { claims, settings } = useLibrary()
  const [open, setOpen] = useState(false)
  const [done, setDone] = useState(() => followed(eventId))
  const support = pushSupport()
  const players = [...p.folded.players.values()].filter((x) => x.status === 'active').sort((a, b) => a.name.localeCompare(b.name))
  const me = players.filter((x) => claims.some((c) => c.id === x.id))
  if (p.folded.finalized || support === 'none') return null
  if (settings.notify && (me.length || done)) return <p className="hint">{me.length ? `You’ll be told when ${me.length === 1 ? 'you’re' : `${me.map((x) => x.name).join(' or ')} is`} up, and when results are final.` : 'You’ll be told when results are final.'}</p>
  const start = (who?: { id: string; name: string }) => {
    setOpen(false)
    attempt((async () => {
      await turnOn(who ? [...claims.map((c) => c.id), who.id] : [], eventId)
      if (who) await saveClaim({ id: who.id, name: who.name })
      else try { localStorage.setItem(followKey(eventId), '1') } catch { /* only hides the button */ }
      setDone(true)
    })(), who ? `Done. You’ll be told when ${who.name} is up.` : 'Done. You’ll be told when results are final.')
  }
  return (
    <>
      <button className="btn quiet" onClick={() => setOpen(true)}><Icon name="bell" size={20} />Notify me when I’m up</button>
      {open && (
        <Sheet title="Who are you?" onClose={() => setOpen(false)}>
          {support !== 'ok' ? <p>{WHY[support]}</p> : (
            <>
              <p>We’ll tell this phone when your card is ready, when you’re up after a wait, and when results are final.</p>
              <div className="list">
                {(me.length ? me : players).map((x) => <button key={x.id} className="format-row slim" onClick={() => start(x)}><strong>{x.name}</strong></button>)}
                <button className="format-row slim" onClick={() => start()}><span className="grow"><strong>Just watching</strong><span>Only tell me the final results.</span></span></button>
              </div>
            </>
          )}
        </Sheet>
      )}
    </>
  )
}
