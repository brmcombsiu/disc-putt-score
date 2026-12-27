import { useState } from 'react'
import { isBracketable, isFieldContest, sideName, type Card, type EventBody, type Player } from '../engine'
import { CLOUD } from '../config/site'
import { removeEvent, useLibrary } from '../store/library'
import { forgetOpenEvent } from '../store/live'
import { randomId } from '../sync/codes'
import { checkIn, DealSheet, fromAsk, ScoreAsks } from './CheckIn'
import { PlayerPicker } from './Create'
import { isSame, type Ask } from '../sync/ask'
import { attempt, Choice, Field, Icon, NumberField, say, Sheet, Stepper, Toggle } from './components'
import type { EventProps } from './Event'
import { go } from './router'
import { canAdjust, PointsSheet } from './Points'
import { bestCard, canSpread, untouched, type Where } from './setup'

type Open = { kind: 'add' } | { kind: 'player'; id: string } | { kind: 'card'; id: string | null } | { kind: 'bracket' } | { kind: 'delete' } | { kind: 'note' } | { kind: 'deal' } | null

export function Manage({ live, snap, p, base, add }: EventProps & { add?: boolean }) {
  const [open, setOpen] = useState<Open>(add && !p.folded.finalized ? { kind: 'add' } : null)
  const { folded, config } = p
  const close = () => setOpen(null)
  const locked = folded.finalized
  const name = (id: string) => sideName(folded, p.sides.get(id))
  return (
    <>
      <div className="list group">
        <button className="format-row" onClick={() => go(`${base}/finish`)}><span className="grow"><strong>{locked ? 'Results and payouts' : 'Finish'}</strong><span>Ties, payouts, final results.</span></span><Icon name="next" size={20} /></button>
        <button className="format-row" onClick={() => go(`${base}/review`)}><span className="grow"><strong>History</strong><span>Every score, correction and undo.</span></span><Icon name="next" size={20} /></button>
        {!locked && <button className="format-row" onClick={() => go(`${base}/rules`)}><span className="grow"><strong>Rules</strong><span>{config.name}. Changes re-score the whole event.</span></span><Icon name="next" size={20} /></button>}
        {isBracketable(config.contest) && !locked && <button className="format-row" onClick={() => setOpen({ kind: 'bracket' })}><span className="grow"><strong>Bracket</strong><span>{p.bracket ? 'Running. Tap to restart or remove it.' : 'Seed one from the standings or pools.'}</span></span><Icon name="next" size={20} /></button>}
      </div>

      <ScoreAsks live={live} snap={snap} p={p} />
      <section aria-labelledby="m-players">
        <div className="section-head"><h2 id="m-players">Players <span className="count">{folded.players.size}</span></h2>{!locked && <button className="btn small" onClick={() => setOpen({ kind: 'add' })}>Add players{snap.asks.length ? ` (${snap.asks.length} asking)` : ''}</button>}</div>
        <div className="list group">{[...folded.players.values()].map((x) => <button key={x.id} className="format-row slim" disabled={locked} onClick={() => setOpen({ kind: 'player', id: x.id })}><span className="grow"><strong>{x.name}</strong></span><span className="hint">{x.status === 'withdrawn' ? 'Withdrawn' : [x.division, x.handicap ? `hcp ${x.handicap}` : ''].filter(Boolean).join(', ')}</span></button>)}</div>
      </section>

      <section aria-labelledby="m-cards">
        <div className="section-head"><h2 id="m-cards">{isBracketable(config.contest) ? 'Matches' : 'Cards'} <span className="count">{p.cards.length}</span></h2>{!locked && <button className="btn small" onClick={() => setOpen({ kind: 'card', id: null })}>{isBracketable(config.contest) ? 'New match' : 'New card'}</button>}</div>
        {p.unassigned.length > 0 && !p.bracket && <p className="note">Not on a card: {p.unassigned.map(name).join(', ')}</p>}
        <div className="list group">{p.cards.map((c) => <button key={c.id} className="format-row slim" disabled={locked} onClick={() => setOpen({ kind: 'card', id: c.id })}><span className="grow"><strong>{c.label}</strong><span>{c.sideIds.map(name).join(', ') || 'Empty'}</span></span></button>)}</div>
        {!locked && untouched(p) && folded.players.size > 0 && <button className="btn quiet" onClick={() => setOpen({ kind: 'deal' })}>{p.cards.length || p.bracket ? 'Deal again' : 'Deal cards'}</button>}
      </section>
      <div className="actions">{!locked && <button className="btn" onClick={() => setOpen({ kind: 'note' })}>Add a note</button>}<button className="btn quiet danger" onClick={() => setOpen({ kind: 'delete' })}>Delete from this phone</button></div>

      {open?.kind === 'add' && <AddSheet live={live} p={p} asks={snap.asks} onClose={close} />}
      {open?.kind === 'player' && <PlayerSheet live={live} snap={snap} p={p} player={folded.players.get(open.id)} onClose={close} />}
      {open?.kind === 'card' && <CardSheet key={open.id ?? 'new'} live={live} p={p} card={p.cards.find((c) => c.id === open.id)} onClose={close} />}
      {open?.kind === 'deal' && <DealSheet live={live} p={p} onClose={close} />}
      {open?.kind === 'bracket' && <BracketSheet live={live} p={p} base={base} onClose={close} />}
      {open?.kind === 'note' && <NoteSheet onClose={close} onSave={(text) => { live.append([{ t: 'note', text }]); close(); say('Added to the history.') }} />}
      {open?.kind === 'delete' && (
        <Sheet title="Delete this event?" onClose={close}>
          <p>{CLOUD ? 'It’s removed from your phones, along with your scorer code. People who joined keep watching the online copy.' : 'It’s removed from this phone, along with your scorer code. Other phones keep their copies.'}</p>
          <button className="btn danger big" onClick={() => { const { id } = live.getSnapshot().record; forgetOpenEvent(id); go('/', true); attempt(removeEvent(id), 'Event deleted from this phone.') }}>{CLOUD ? 'Delete from my phones' : 'Delete event'}</button>
          {CLOUD && <button className="btn quiet danger" onClick={() => attempt(live.eraseOnline().then(() => { const { id } = live.getSnapshot().record; forgetOpenEvent(id); go('/', true); return removeEvent(id) }), 'Deleted everywhere online.')}>Delete the online copy too</button>}
        </Sheet>
      )}
    </>
  )
}

function NoteSheet({ onClose, onSave }: { onClose: () => void; onSave: (t: string) => void }) {
  const [text, setText] = useState('')
  return <Sheet title="Add a note" onClose={onClose}><Field label="Note"><input value={text} maxLength={300} onChange={(e) => setText(e.target.value)} /></Field><button className="btn primary big" disabled={!text.trim()} onClick={() => onSave(text.trim())}>Add to history</button></Sheet>
}

type SheetProps = Pick<EventProps, 'live' | 'p'> & { onClose: () => void }

function AddSheet({ live, p, asks, onClose }: SheetProps & { asks: Ask[] }) {
  const { roster } = useLibrary()
  const [picked, setPicked] = useState<string[]>([])
  const [skipped, setSkipped] = useState<string[]>([])
  const field = isFieldContest(p.config.contest)
  const open = field ? p.cards.filter((c) => !c.closed) : []
  const [where, setWhere] = useState<Where>(open.length ? 'auto' : 'later')
  const [ownCard, setOwnCard] = useState(true)
  const asking = asks.filter((a) => !skipped.includes(a.id)).map((ask) => ({ ask, player: fromAsk(ask) }))
  const chosen = [...new Map([...asking.map((x) => x.player), ...picked.flatMap((id) => roster.find((r) => r.id === id) ?? [])].filter((r) => !p.folded.players.has(r.id)).map((r) => [r.id, r])).values()]
  const { size } = p.config.sides
  const auto = bestCard(p, open)
  const cardHint = (c: Card) => `${c.label}, ${c.sideIds.length} on it${p.results.get(c.id)?.done ? ', done' : p.results.get(c.id)?.started ? ', started' : ''}`
  const save = () => {
    checkIn(live, p, chosen, where, asking.map((x) => ({ ask: x.ask, playerId: x.player.id })), ownCard)
    const on = where === 'auto' ? (chosen.length > size ? 'the emptiest cards' : auto?.label) : where === 'new' ? 'a new card' : open.find((c) => c.id === where)?.label
    say(on ? `Checked in and added to ${on}.` : p.cards.length ? 'Checked in. Add them to a card next.' : 'Checked in.')
    onClose()
  }
  return <Sheet title="Add players" onClose={onClose}>
    {asks.length > 0 && (
      <section aria-labelledby="a-ask">
        <h3 id="a-ask">Asking to play</h3>
        <div className="chips" role="group" aria-labelledby="a-ask">{asks.map((a) => { const on = !skipped.includes(a.id); return <button key={a.id} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setSkipped(on ? [...skipped, a.id] : skipped.filter((x) => x !== a.id))}>{a.name}</button> })}</div>
        {skipped.length > 0 && <button className="btn small quiet" onClick={() => { live.ignoreAsks(skipped); setSkipped([]) }}>Ignore {skipped.length === 1 ? 'the one' : `the ${skipped.length}`} not picked</button>}
      </section>
    )}
    <PlayerPicker picked={picked} onChange={setPicked} exclude={[...p.folded.players.keys()]} />{size > 1 && <p className="hint">Picked in order, {size} to a team.</p>}
    {open.length > 0 && <Field label="Card" hint={where === 'auto' ? 'Cards that haven’t started and have room come first.' : ''}><select value={where} onChange={(e) => setWhere(e.target.value)}><option value="auto">Choose for me{auto && chosen.length <= size ? ` (${auto.label})` : ''}</option>{open.map((c) => <option key={c.id} value={c.id}>{cardHint(c)}</option>)}<option value="new">New card</option><option value="later">Decide later</option></select></Field>}
    {asking.some((x) => x.ask.pub) && <Toggle label="Let them score their own card" hint="From their own phone. They can’t change other cards or the event." checked={ownCard} onChange={setOwnCard} />}
    <button className="btn primary big" disabled={!chosen.length} onClick={save}>Check in {chosen.length || ''}</button></Sheet>
}

function PlayerSheet({ live, snap, p, player, onClose }: SheetProps & Pick<EventProps, 'snap'> & { player: Player | undefined }) {
  const [x, setX] = useState(player)
  const [points, setPoints] = useState(false)
  if (!x || !player) return null
  if (points) return <PointsSheet live={live} p={p} playerIds={[player.id]} onClose={onClose} />
  const phones = [...p.folded.grants].filter(([, id]) => id === player.id).map(([pub]) => pub)
  // A phone turned down earlier can still be let in here.
  const waiting = (snap.sync?.asks ?? []).flatMap((a) => (a.pub && isSame(a, player) && !p.folded.grants.has(a.pub) ? [a.pub] : []))
  return (
    <Sheet title={player.name} onClose={onClose}>
      <Field label="Name"><input value={x.name} maxLength={40} onChange={(e) => setX({ ...x, name: e.target.value })} /></Field>
      <div className="grid"><NumberField label="Handicap" value={x.handicap} onChange={(handicap) => setX({ ...x, handicap })} /><Field label="Division"><input value={x.division ?? ''} maxLength={30} onChange={(e) => setX({ ...x, division: e.target.value })} /></Field></div>
      <Toggle label="Still playing" hint="Turn off to withdraw them. Their scores stay." checked={x.status === 'active'} onChange={(on) => setX({ ...x, status: on ? 'active' : 'withdrawn' })} />
      {(phones.length > 0 || waiting.length > 0 || canAdjust(p)) && (
        <div className="actions">
          {canAdjust(p) && <button className="btn" onClick={() => setPoints(true)}>Extra points or penalty</button>}
          {phones.length > 0 && <button className="btn quiet" onClick={() => { live.append(phones.map((pub): EventBody => ({ t: 'grant', pub, playerId: player.id, off: true }))); live.ignoreAsks(phones); say(`${player.name}’s phone can only watch now.`); onClose() }}>Stop their phone scoring</button>}
          {!phones.length && waiting.length > 0 && <button className="btn" onClick={() => { live.append(waiting.map((pub): EventBody => ({ t: 'grant', pub, playerId: player.id }))); say(`${player.name} can score their own card.`); onClose() }}>Let their phone score their card</button>}
        </div>
      )}
      <button className="btn primary big" disabled={!x.name.trim() || !Number.isFinite(x.handicap)} onClick={() => { const { division, ...rest } = x; live.append([{ t: 'player', player: { ...rest, name: x.name.trim(), ...(division?.trim() ? { division: division.trim() } : {}) } }]); onClose() }}>Save</button>
    </Sheet>
  )
}

function CardSheet({ live, p, card, onClose }: SheetProps & { card: Card | undefined }) {
  const h2h = isBracketable(p.config.contest)
  const [c, setC] = useState<Card>(() => card ?? { id: randomId(8), label: `${h2h ? 'Match' : 'Card'} ${p.cards.length + 1}`, sideIds: [], startUnit: 0 })
  const field = isFieldContest(p.config.contest)
  const started = !!card && !!p.results.get(card.id)?.started
  const toggle = (id: string) => setC({ ...c, sideIds: c.sideIds.includes(id) ? c.sideIds.filter((x) => x !== id) : [...c.sideIds, id] })
  // Changing who is in a started head-to-head game would rewrite what already happened.
  const fixed = started && !field
  const save = () => {
    const bodies: EventBody[] = [{ t: 'card', card: { ...c, label: c.label.trim() || 'Card' } }]
    // In whole-field formats a player is on one card at a time.
    if (field) for (const o of p.cards) if (o.id !== c.id && o.sideIds.some((s) => c.sideIds.includes(s))) bodies.push({ t: 'card', card: { ...o, sideIds: o.sideIds.filter((s) => !c.sideIds.includes(s)) } })
    live.append(bodies)
    onClose()
  }
  return (
    <Sheet title={card ? card.label : h2h ? 'New match' : 'New card'} onClose={onClose}>
      <Field label="Name"><input value={c.label} maxLength={40} onChange={(e) => setC({ ...c, label: e.target.value })} /></Field>
      {fixed ? <p className="hint">Play has started, so the sides are locked.</p> : (
        <div className="chips" role="group" aria-label="On this card">{[...p.sides.values()].map((s) => <button key={s.id} className={`chip ${c.sideIds.includes(s.id) ? 'on' : ''}`} aria-pressed={c.sideIds.includes(s.id)} onClick={() => toggle(s.id)}>{sideName(p.folded, s)}</button>)}</div>
      )}
      {canSpread(p.config) && <Stepper label="Starts at" value={c.startUnit} min={0} max={p.config.structure.units.length - 1} format={(n) => p.config.structure.units[n]?.label ?? ''} onChange={(startUnit) => setC({ ...c, startUnit })} />}
      {card && <Toggle label="End this card now" hint={field ? 'Stops asking for more putts.' : 'The leader wins. Level is a tie.'} checked={!!c.closed} onChange={(closed) => setC({ ...c, closed })} />}
      <button className="btn primary big" disabled={h2h && c.sideIds.length !== 2} onClick={save}>{h2h && c.sideIds.length !== 2 ? 'Pick two sides' : 'Save'}</button>
      {card && !started && <button className="btn quiet" onClick={() => { live.append([{ t: 'card-removed', cardId: card.id }]); onClose() }}>Remove card</button>}
    </Sheet>
  )
}

function BracketSheet({ live, p, base, onClose }: SheetProps & { base: string }) {
  const pools = [...p.pools.values()]
  const [kind, setKind] = useState<'single' | 'double'>('single')
  const [advance, setAdvance] = useState(2)
  const [size, setSize] = useState(Math.min(8, p.standings.length))
  // Pool winners are seeded first, then runners-up, so they meet late.
  const seeds = pools.length > 1
    ? Array.from({ length: advance }, (_, i) => pools.flatMap((rows) => (rows[i] && !rows[i].withdrawn ? [rows[i].sideId] : []))).flat()
    : p.standings.filter((s) => !s.withdrawn).slice(0, size).map((s) => s.sideId)
  const begin = () => {
    // Cards from an earlier bracket would feed results into the new one.
    const old = p.cards.filter((c) => c.bracketMatchId).map((c): EventBody => ({ t: 'card-removed', cardId: c.id }))
    live.append([...old, { t: 'bracket', bracket: { kind, seeds } }])
    onClose()
    go(`${base}/board`)
  }
  return (
    <Sheet title="Bracket" onClose={onClose}>
      {p.bracket && <p className="alert">Starting again clears the current bracket and its match scores.</p>}
      <Choice label="Format" value={kind} options={[['single', 'Single elimination'], ['double', 'Double elimination']]} onChange={setKind} />
      {pools.length > 1 ? <Stepper label="Advance from each pool" value={advance} min={1} max={Math.max(1, ...pools.map((r) => r.length))} onChange={setAdvance} /> : <Stepper label="Sides in the bracket" value={size} min={2} max={Math.min(64, Math.max(2, p.standings.length))} onChange={setSize} />}
      <ol className="seeds">{seeds.map((s) => <li key={s}>{sideName(p.folded, p.sides.get(s))}</li>)}</ol>
      <button className="btn primary big" disabled={seeds.length < 2} onClick={begin}>Start with {seeds.length}</button>
      {p.bracket && <button className="btn quiet" onClick={() => { live.append([{ t: 'bracket', bracket: null }]); onClose() }}>Remove the bracket</button>}
    </Sheet>
  )
}
