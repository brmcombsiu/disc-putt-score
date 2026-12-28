import { useState } from 'react'
import { CLOUD } from '../config/site'
import { isBracketable, type EventBody, type Projection } from '../engine'
import type { RosterPlayer } from '../store/db'
import { getLibrary, savePlayers } from '../store/library'
import type { LiveEvent, LiveSnapshot } from '../store/live'
import type { Ask } from '../sync/ask'
import { randomId } from '../sync/codes'
import { appUrl } from '../sync/share'
import { QR, say, Sheet, shareLink } from './components'
import { newPlayer, SetupFields, toPlayer } from './Create'
import type { EventProps } from './Event'
import { findByName } from './Roster'
import { go } from './router'
import { admit, DEFAULT_SETUP, redeal, untouched, type SetupOptions, type Where } from './setup'

/** Someone already on the roster keeps their entry, so their season carries on. */
export function fromAsk(a: Ask): RosterPlayer {
  const { roster } = getLibrary()
  return roster.find((r) => r.id === a.id) ?? findByName(roster, a.name) ?? { ...newPlayer(a.name), id: a.id }
}

/** Adds people to the event. Anyone who asked from their own phone may be let score their own card. */
export function checkIn(live: LiveEvent, p: Projection, people: RosterPlayer[], where: Where, asks: { ask: Ask; playerId: string }[], ownCard: boolean): void {
  const { roster } = getLibrary()
  const chosen = people.filter((r, i) => !p.folded.players.has(r.id) && people.findIndex((x) => x.id === r.id) === i)
  const fresh = chosen.filter((j) => !roster.some((r) => r.id === j.id && !r.archived))
  if (fresh.length) savePlayers(fresh.map(({ archived: _was, ...r }) => r)).catch(() => say('Couldn’t save the roster.'))
  const phones = asks.flatMap(({ ask, playerId }) => (ask.pub ? [{ pub: ask.pub, playerId }] : []))
  const grants = ownCard ? phones.map((x): EventBody => ({ t: 'grant', ...x })) : []
  // Turned off on purpose, so don't ask about these phones again.
  if (!ownCard && phones.length) live.ignoreAsks(phones.map((x) => x.pub))
  live.append([...admit(p, chosen.map(toPlayer), where, () => randomId(8)), ...grants])
}

/** Players already in the event whose phones want to score. */
export function ScoreAsks({ live, snap, p }: Pick<EventProps, 'live' | 'snap' | 'p'>) {
  if (!snap.canScore || p.folded.finalized || !snap.scoreAsks.length) return null
  return (
    <section aria-labelledby="h-own">
      <h2 id="h-own">Asking to score their own card</h2>
      {snap.scoreAsks.map(({ pub, playerId }) => {
        const name = p.folded.players.get(playerId)?.name ?? ''
        return (
          <div key={pub} className="row">
            <span className="grow">{name}</span>
            <button className="btn small quiet" onClick={() => live.ignoreAsks([pub])} aria-label={`No, don’t let ${name}’s phone score`}>No</button>
            <button className="btn small" onClick={() => { live.append([{ t: 'grant', pub, playerId }]); say(`${name} can score their own card.`) }} aria-label={`Allow ${name}’s phone to score their card`}>Allow</button>
          </div>
        )
      })}
      <p className="hint">Only allow a phone you know is theirs. It can change scores on their card and nothing else.</p>
    </section>
  )
}

/** The Cards page before anyone has been dealt one. */
export function CheckInPage({ live, snap, p, base }: EventProps) {
  const [dealing, setDealing] = useState(false)
  const people = [...p.folded.players.values()].filter((x) => x.status === 'active')
  const matches = isBracketable(p.config.contest)
  const link = CLOUD ? `${location.origin}/l/${snap.record.id}` : appUrl(`/join?c=V${snap.record.id}`)
  const list = <ul className="checked-in" aria-label="Checked in">{people.map((x) => <li key={x.id}>{x.name}</li>)}</ul>
  if (!snap.canScore)
    return (
      <section aria-labelledby="h-in">
        <h2 id="h-in">Checked in <span className="count">{people.length}</span></h2>
        <p>{matches ? 'Matches' : 'Cards'} haven’t been set up yet. They’ll show up here.</p>
        {list}
      </section>
    )
  const add = (asks: LiveSnapshot['asks']) => {
    const who = asks.map((ask) => ({ ask, player: fromAsk(ask) }))
    checkIn(live, p, who.map((x) => x.player), 'later', who.map((x) => ({ ask: x.ask, playerId: x.player.id })), true)
  }
  return (
    <>
      {snap.asks.length > 0 && (
        <section aria-labelledby="h-ask">
          <h2 id="h-ask">Asking to play <span className="count">{snap.asks.length}</span></h2>
          {snap.asks.map((a) => <div key={a.id} className="row"><span className="grow">{a.name}</span><button className="btn small quiet" onClick={() => live.ignoreAsks([a.id])} aria-label={`No, don’t add ${a.name}`}>No</button><button className="btn small" onClick={() => add([a])} aria-label={`Check in ${a.name}`}>Check in</button></div>)}
          {snap.asks.length > 1 && <button className="btn" onClick={() => add(snap.asks)}>Check in all {snap.asks.length}</button>}
          {CLOUD && <p className="hint">Anyone checked in from their own phone can score their own card. You can turn that off for a player in Manage.</p>}
        </section>
      )}
      <section aria-labelledby="h-in">
        <div className="section-head"><h2 id="h-in">Checked in <span className="count">{people.length}</span></h2><button className="btn small" onClick={() => go(`${base}/manage?add=1`)}>Add players</button></div>
        {people.length ? list : <p className="empty">Nobody yet. Add names, or let people scan the code.</p>}
      </section>
      <button className="btn primary big" disabled={people.length < 1} onClick={() => setDealing(true)}>{matches ? 'Set up matches' : 'Deal cards'}</button>
      {snap.record.live && (
        <section aria-labelledby="h-scan">
          <h2 id="h-scan">Let people check in</h2>
          <div className="invite"><QR text={link} label="QR code to join and check in" /><p className="hint">{CLOUD ? 'They scan this, tap Ask to play and enter their name.' : 'They scan this, enter their name and join.'} You’ll see them here.</p><div className="actions"><button className="btn" onClick={() => void shareLink(p.folded.meta.name, link)}>Send link</button></div></div>
        </section>
      )}
      {dealing && <DealSheet live={live} p={p} onClose={() => setDealing(false)} />}
    </>
  )
}

/** Deals everyone who's checked in. Only offered while no card has a score. */
export function DealSheet({ live, p, onClose }: Pick<EventProps, 'live' | 'p'> & { onClose: () => void }) {
  const [opts, setOpts] = useState<SetupOptions>(() => ({ ...DEFAULT_SETUP, ...p.folded.meta.setup }))
  const count = [...p.folded.players.values()].filter((x) => x.status === 'active').length
  const { problems } = redeal(p, opts, () => 'x', () => 0)
  const matches = isBracketable(p.config.contest)
  const again = p.cards.length > 0 || !!p.bracket
  const deal = () => {
    // Another scorer may have started while this was open.
    const now = live.getSnapshot().projection
    if (!now || !untouched(now)) return say('Scoring has started, so the cards stay as they are.')
    live.append(redeal(now, opts, () => randomId(8), Math.random).bodies)
    say(matches ? 'Matches are set.' : 'Cards are dealt.')
    onClose()
  }
  return (
    <Sheet title={again ? 'Deal again' : matches ? 'Set up matches' : 'Deal cards'} onClose={onClose}>
      {again && <p className="note">This replaces the cards you have now. Nobody has putted yet.</p>}
      <SetupFields config={p.config} opts={opts} set={(patch) => setOpts({ ...opts, ...patch })} />
      {problems.length > 0 && <p className="alert" role="status">{problems[0]}</p>}
      <button className="btn primary big" disabled={!count} onClick={deal}>{matches ? 'Set up' : 'Deal'} {count} {count === 1 ? 'player' : 'players'}</button>
    </Sheet>
  )
}
