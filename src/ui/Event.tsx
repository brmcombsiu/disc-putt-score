import { Suspense, use, useEffect, useRef, useState } from 'react'
import { refreshPush } from '../cloud/push'
import { CLOUD } from '../config/site'
import { isFieldContest, sideName, type Card, type CardResult, type Projection } from '../engine'
import { getLibrary, useLibrary } from '../store/library'
import { openEvent, useLive, type LiveEvent, type LiveSnapshot } from '../store/live'
import { Header, Icon, type IconName, say } from './components'
import { Board } from './Board'
import { CheckInPage, DealSheet, ScoreAsks } from './CheckIn'
import { Finish } from './Finish'
import { showDate } from './Home'
import { Manage } from './Manage'
import { AskToPlay } from './Play'
import { Review } from './Review'
import { go, type Route } from './router'
import { Score } from './Score'
import { Share } from './Share'
import { FormatEditor } from './FormatEditor'
import { untouched } from './setup'
import { randomId } from '../sync/codes'
import { Follow } from './You'

const wants = (asks: { name: string }[]) => (asks.length === 1 ? `${asks[0]?.name ?? ''} wants to play` : `${asks.length} people want to play`)

export interface EventProps { live: LiveEvent; snap: LiveSnapshot; p: Projection; base: string }

/** Where scores are: how many phones are connected and what still only lives here. */
export function SyncChip({ snap, base }: { snap: LiveSnapshot; base: string }) {
  const { sync, pending, record, saveError } = snap
  if (saveError) return <span className="sync bad">Not saved</span>
  const peers = sync?.peers.length ?? 0
  if (CLOUD) {
    const online = sync?.state === 'online'
    const label = !record.live ? 'This phone only' : pending ? (online ? 'Sending…' : `${pending} to send`) : online ? 'Live' : 'Offline'
    return <button className={`sync ${online && record.live && !pending ? 'good' : ''}`} onClick={() => go(`${base}/share`)}>{label}<span className="sr"> Open sharing</span></button>
  }
  const text = !record.live ? 'This phone only' : peers ? `${peers + 1} phones` : pending ? `${pending} to send` : 'No phones nearby'
  return <button className={`sync ${peers ? 'good' : ''}`} onClick={() => go(`${base}/share`)} >{text}<span className="sr"> Open sharing</span></button>
}

export function EventPage({ route }: { route: Route }) {
  const { events } = useLibrary()
  const record = events.find((e) => e.id === route.parts[1])
  if (!record) return <main className="page"><Header title="Event not found" parent="/" /><p>It isn’t on this phone. Ask the scorer for a join code.</p><button className="btn primary" onClick={() => go('/join')}>Join an event</button></main>
  return <Suspense fallback={<main className="page"><p className="loading">Opening…</p></main>}><Loaded key={record.id} id={record.id} route={route} /></Suspense>
}

function Loaded({ id, route }: { id: string; route: Route }) {
  // openEvent caches the open event, so this promise is stable across renders.
  const [promise] = useState(() => {
    const r = getLibrary().events.find((e) => e.id === id)
    return r ? openEvent(r) : Promise.reject(new Error('That event is no longer on this phone.'))
  })
  const live = use(promise)
  const snap = useLive(live)
  const base = `/e/${id}`
  const p = snap.projection
  const { claims } = useLibrary()
  // Lets the event's room know this phone wants to hear about these players.
  const mine = CLOUD && !!p && !p.folded.finalized && claims.some((c) => p.folded.players.has(c.id))
  useEffect(() => { if (mine) void refreshPush(id).catch(() => undefined) }, [mine, id])
  const page = route.parts[2] ?? ''
  // Other pages show a banner; the scoring screen has no room for one.
  const scoring = page === 'score'
  const { asks, canScore } = snap
  const told = useRef(new Set<string>())
  useEffect(() => {
    const fresh = scoring && canScore && !p?.folded.finalized ? asks.filter((a) => !told.current.has(a.id)) : []
    for (const a of fresh) told.current.add(a.id)
    if (fresh.length) say(`${wants(fresh)}. Add them in Manage.`)
  }, [asks, canScore, scoring, p?.folded.finalized])
  if (!p) return <main className="page"><Header title="Joining" parent="/" /><Waiting live={live} snap={snap} /></main>
  const props: EventProps = { live, snap, p, base }
  const alert = snap.saveError ? <p className="alert" role="alert">Scores are on screen but this phone couldn’t save them ({snap.saveError}). Free up some space, then <button className="link" onClick={live.retrySave}>try again</button>.</p> : null

  if (page === 'score') return <Score {...props} cardId={route.parts[3] ?? ''} key={route.parts[3]} alert={alert} />
  if (page === 'board' && route.query.get('tv')) return <Board {...props} tv />
  if (page === 'rules' && snap.canScore)
    return <FormatEditor initial={p.config} title="Change rules" saveLabel="Apply to this event" onClose={`${base}/manage`} note="Every score so far is re-scored with the new rules. The change is kept in the history." onSave={(config) => { live.append([{ t: 'config', config: { ...config, id: `custom-${randomId(8)}` }, reason: config.name }]); go(`${base}/board`, true) }} />

  const dealing = !p.cards.length && !p.bracket && !p.folded.finalized
  const tabs: readonly (readonly [string, string, IconName])[] = [['', 'Cards', 'cards'], ['board', 'Board', 'board'], ['share', 'Share', 'share'], snap.canScore ? ['manage', 'Manage', 'manage'] : ['review', 'History', 'history']]
  const tab = page === 'finish' || (page === 'review' && snap.canScore) ? 'manage' : page
  return (
    <main className="page with-tabs">
      <Header title={p.folded.meta.name} sub={[p.folded.finalized ? 'Final' : '', showDate(p.folded.meta.date), p.config.name].filter(Boolean).join(' · ')} parent="/" right={<SyncChip snap={snap} base={base} />} />
      {alert}
      {p.folded.conflicts.length > 0 && page !== 'review' && (
        <button className="alert as-button" onClick={() => go(`${base}/review`)}>{p.folded.conflicts.length === 1 ? 'Two scorers disagree on a putt.' : `Scorers disagree on ${p.folded.conflicts.length} putts.`} <u>Review</u></button>
      )}
      {canScore && asks.length > 0 && !p.folded.finalized && page !== 'manage' && !(page === '' && dealing) && <button className="alert as-button" onClick={() => go(`${base}/manage?add=1`)}>{wants(asks)}. <u>Add</u></button>}
      {(page === '' || page === 'board') && <AskToPlay live={live} snap={snap} p={p} />}
      {page === '' && <ScoreAsks live={live} snap={snap} p={p} />}
      {page === '' && (dealing ? <CheckInPage {...props} /> : <Cards {...props} />)}
      {page === 'board' && <Board {...props} />}
      {page === 'share' && <Share {...props} />}
      {page === 'manage' && snap.canScore && <Manage {...props} add={route.query.has('add')} />}
      {page === 'review' && <Review {...props} />}
      {page === 'finish' && <Finish {...props} />}
      <nav className="tabs" aria-label="Event">
        {tabs.map(([path, label, icon]) => <button key={path} aria-current={tab === path ? 'page' : undefined} onClick={() => go(path ? `${base}/${path}` : base, true)}><Icon name={icon} size={22} />{label}</button>)}
      </nav>
    </main>
  )
}

function Waiting({ live, snap }: { live: LiveEvent; snap: LiveSnapshot }) {
  const s = snap.sync
  if (CLOUD) {
    const empty = s?.synced
    return (
      <div className="waiting">
        <p className="big-text">{empty ? 'Nothing here yet' : s?.state === 'error' ? 'This event is gone' : 'Getting the scores…'}</p>
        <p>{empty ? 'Check the code. If it’s right, the scorer’s phone hasn’t been online since the event started. It will appear here as soon as it is.' : s?.detail || 'This needs a connection the first time.'}</p>
        <button className="btn" onClick={() => void live.connect()}>Try again</button>
      </div>
    )
  }
  return (
    <div className="waiting">
      <p className="big-text">{s?.peers.length ? 'Connected. Getting the scores…' : 'Looking for a phone that has this event…'}</p>
      <p>{s?.detail || 'Keep the scorer’s phone open on the event. This usually takes under a minute.'}</p>
      <button className="btn" onClick={() => void live.connect()}>Try again</button>
      <p className="hint">Still stuck? Get both phones on the same Wi-Fi, or ask the scorer to send the event file and open it in Settings.</p>
    </div>
  )
}

export const cardName = (p: Projection, c: Card) => c.sideIds.map((s) => sideName(p.folded, p.sides.get(s))).join(p.results.get(c.id)?.lines.length === 2 && !isFieldContest(p.config.contest) ? ' vs ' : ', ')

export function CardRow({ p, card, r, base, mine }: { p: Projection; card: Card; r: CardResult; base: string; mine?: boolean }) {
  const field = isFieldContest(p.config.contest)
  // Where to find them on the course says more than a percentage.
  const where = r.next ? `${r.next.unitLabel}${p.config.structure.rounds > 1 ? `, round ${r.next.round + 1}` : ''}` : `${Math.round(r.progress * 100)}%`
  return (
    <button className="card-row" onClick={() => go(`${base}/score/${card.id}`)}>
      <span className="card-row-top"><strong>{card.label}{mine && <span className="tag live">Yours to score</span>}</strong><span>{r.done ? 'Done' : r.started ? (field ? where : r.headline) : 'Not started'}</span></span>
      <span className="card-row-names">{cardName(p, card) || 'Empty card'}</span>
      {r.done && !field && <span className="card-row-names">{r.headline}</span>}
      <span className="meter" aria-hidden="true"><span style={{ transform: `scaleX(${r.progress})` }} /></span>
    </button>
  )
}

function Cards({ live, snap, p, base }: EventProps) {
  const [dealing, setDealing] = useState(false)
  const cards = p.cards.flatMap((c) => { const r = p.results.get(c.id); return r ? [{ c, r }] : [] })
  // Your own card first, so it's one tap away.
  const active = cards.filter((x) => !x.r.done).sort((a, b) => Number(!snap.canScore && snap.myCards.has(b.c.id)) - Number(!snap.canScore && snap.myCards.has(a.c.id)))
  const done = cards.filter((x) => x.r.done)
  const pools = [...new Set(active.map((x) => x.c.pool ?? ''))]
  return (
    <>
      {!cards.length && <p className="empty">{p.bracket ? 'Start matches from the bracket.' : snap.canScore ? 'No cards yet. Add players and cards in Manage.' : 'The scorer hasn’t set up cards yet.'}</p>}
      {p.bracket && <button className="btn primary big" onClick={() => go(`${base}/board`)}>Open the bracket</button>}
      {pools.map((pool) => (
        <section key={pool} aria-label={pool || 'Cards in play'}>
          {pool && <h2>{pool}</h2>}
          <div className="list">{active.filter((x) => (x.c.pool ?? '') === pool).map(({ c, r }) => <CardRow key={c.id} p={p} card={c} r={r} base={base} mine={!snap.canScore && snap.myCards.has(c.id)} />)}</div>
        </section>
      ))}
      {snap.canScore && cards.length > 0 && !active.length && !p.folded.finalized && !(p.bracket && !p.bracket.champion) && <button className="btn primary big" onClick={() => go(`${base}/finish`)}>Every card is in. Finish up</button>}
      {snap.canScore && untouched(p) && cards.length > 0 && <button className="btn quiet" onClick={() => setDealing(true)}>Deal again</button>}
      {dealing && <DealSheet live={live} p={p} onClose={() => setDealing(false)} />}
      {CLOUD && snap.record.live && <Follow p={p} eventId={snap.record.id} />}
      {done.length > 0 && <section aria-labelledby="h-done"><h2 id="h-done">Done</h2><div className="list">{done.map(({ c, r }) => <CardRow key={c.id} p={p} card={c} r={r} base={base} />)}</div></section>}
    </>
  )
}
