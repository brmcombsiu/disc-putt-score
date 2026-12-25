import { useState } from 'react'
import { isBracketable, isFieldContest, sideName, type Card, type EventBody, type Player } from '../engine'
import { CLOUD } from '../config/site'
import { removeEvent, savePlayers, useLibrary } from '../store/library'
import { forgetOpenEvent } from '../store/live'
import { randomId } from '../sync/codes'
import { newPlayer, PlayerPicker, toPlayer } from './Create'
import type { RosterPlayer } from '../store/db'
import { isSame, type Ask } from '../sync/ask'
import { attempt, Choice, Field, NumberField, say, Sheet, Stepper, Toggle } from './components'
import type { EventProps } from './Event'
import { go } from './router'
import { canSpread } from './setup'

type Open = { kind: 'add' } | { kind: 'player'; id: string } | { kind: 'card'; id: string | null } | { kind: 'bracket' } | { kind: 'delete' } | { kind: 'note' } | null

export function Manage({ live, snap, p, base, add }: EventProps & { add?: boolean }) {
  const [open, setOpen] = useState<Open>(add && !p.folded.finalized ? { kind: 'add' } : null)
  const { folded, config } = p
  const close = () => setOpen(null)
  const locked = folded.finalized
  const name = (id: string) => sideName(folded, p.sides.get(id))
  return (
    <>
      <div className="list">
        <button className="format-row" onClick={() => go(`${base}/finish`)}><span className="grow"><strong>{locked ? 'Results and payouts' : 'Finish'}</strong><span>Ties, payouts, final results.</span></span></button>
        <button className="format-row" onClick={() => go(`${base}/review`)}><span className="grow"><strong>History</strong><span>Every score, correction and undo.</span></span></button>
        {!locked && <button className="format-row" onClick={() => go(`${base}/rules`)}><span className="grow"><strong>Rules</strong><span>{config.name}. Changes re-score the whole event.</span></span></button>}
        {isBracketable(config.contest) && !locked && <button className="format-row" onClick={() => setOpen({ kind: 'bracket' })}><span className="grow"><strong>Bracket</strong><span>{p.bracket ? 'Running. Tap to restart or remove it.' : 'Seed one from the standings or pools.'}</span></span></button>}
      </div>

      <section aria-labelledby="m-players">
        <h2 id="m-players">Players <span className="count">{folded.players.size}</span></h2>
        <div className="list">{[...folded.players.values()].map((x) => <button key={x.id} className="format-row slim" disabled={locked} onClick={() => setOpen({ kind: 'player', id: x.id })}><span className="grow"><strong>{x.name}</strong></span><span className="hint">{x.status === 'withdrawn' ? 'Withdrawn' : [x.division, x.handicap ? `hcp ${x.handicap}` : ''].filter(Boolean).join(', ')}</span></button>)}</div>
        {!locked && <button className="btn" onClick={() => setOpen({ kind: 'add' })}>Add players{snap.asks.length ? ` (${snap.asks.length} asking)` : ''}</button>}
      </section>

      <section aria-labelledby="m-cards">
        <h2 id="m-cards">{isBracketable(config.contest) ? 'Matches' : 'Cards'} <span className="count">{p.cards.length}</span></h2>
        {p.unassigned.length > 0 && !p.bracket && <p className="note">Not on a card: {p.unassigned.map(name).join(', ')}</p>}
        <div className="list">{p.cards.map((c) => <button key={c.id} className="format-row slim" disabled={locked} onClick={() => setOpen({ kind: 'card', id: c.id })}><span className="grow"><strong>{c.label}</strong><span>{c.sideIds.map(name).join(', ') || 'Empty'}</span></span></button>)}</div>
        {!locked && <button className="btn" onClick={() => setOpen({ kind: 'card', id: null })}>{isBracketable(config.contest) ? 'New match' : 'New card'}</button>}
      </section>
      <div className="actions">{!locked && <button className="btn" onClick={() => setOpen({ kind: 'note' })}>Add a note</button>}<button className="btn quiet danger" onClick={() => setOpen({ kind: 'delete' })}>Delete from this phone</button></div>

      {open?.kind === 'add' && <AddSheet live={live} p={p} asks={snap.asks} onClose={close} />}
      {open?.kind === 'player' && <PlayerSheet live={live} player={folded.players.get(open.id)} onClose={close} />}
      {open?.kind === 'card' && <CardSheet key={open.id ?? 'new'} live={live} p={p} card={p.cards.find((c) => c.id === open.id)} onClose={close} />}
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
  // Someone already on the roster keeps their entry, so their season carries on.
  const joining = asks.filter((a) => !skipped.includes(a.id)).map((a): RosterPlayer => roster.find((r) => r.id === a.id) ?? roster.find((r) => isSame(a, r)) ?? { ...newPlayer(a.name), id: a.id })
  const chosen = [...new Map([...joining, ...picked.flatMap((id) => roster.find((r) => r.id === id) ?? [])].filter((r) => !p.folded.players.has(r.id)).map((r) => [r.id, r])).values()]
  const { size } = p.config.sides
  const save = () => {
    const players = chosen.map(toPlayer)
    const fresh = joining.filter((j) => !roster.some((r) => r.id === j.id && !r.archived))
    if (fresh.length) savePlayers(fresh.map(({ archived: _was, ...r }) => r)).catch(() => say('Couldn’t save the roster.'))
    const bodies: EventBody[] = players.map((player) => ({ t: 'player', player }))
    const sideIds: string[] = []
    if (size === 1) sideIds.push(...players.map((x) => x.id))
    else for (let i = 0; i < players.length; i += size) {
      const team = players.slice(i, i + size)
      const id = randomId(8)
      sideIds.push(id)
      bodies.push({ t: 'side', side: { id, playerIds: team.map((x) => x.id), name: team.map((x) => x.name).join(' & ') } })
    }
    // Whole-field formats can absorb people anywhere; put them on the emptiest cards.
    if (isFieldContest(p.config.contest)) {
      const cards = p.cards.filter((c) => !c.closed).map((c) => ({ ...c, sideIds: [...c.sideIds] }))
      const touched = new Set<Card>()
      for (const id of sideIds) {
        const c = cards.reduce<Card | undefined>((a, b) => (!a || b.sideIds.length < a.sideIds.length ? b : a), undefined)
        if (!c) break
        c.sideIds.push(id)
        touched.add(c)
      }
      bodies.push(...[...touched].map((card): EventBody => ({ t: 'card', card })))
    }
    live.append(bodies)
    say(isFieldContest(p.config.contest) && p.cards.length ? 'Checked in and added to the smallest card.' : 'Checked in. Add them to a card next.')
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
    <PlayerPicker picked={picked} onChange={setPicked} exclude={[...p.folded.players.keys()]} />{size > 1 && <p className="hint">Picked in order, {size} to a team.</p>}<button className="btn primary big" disabled={!chosen.length} onClick={save}>Check in {chosen.length || ''}</button></Sheet>
}

function PlayerSheet({ live, player, onClose }: { live: EventProps['live']; player: Player | undefined; onClose: () => void }) {
  const [x, setX] = useState(player)
  if (!x || !player) return null
  return (
    <Sheet title={player.name} onClose={onClose}>
      <Field label="Name"><input value={x.name} maxLength={40} onChange={(e) => setX({ ...x, name: e.target.value })} /></Field>
      <div className="grid"><NumberField label="Handicap" value={x.handicap} onChange={(handicap) => setX({ ...x, handicap })} /><Field label="Division"><input value={x.division ?? ''} maxLength={30} onChange={(e) => setX({ ...x, division: e.target.value })} /></Field></div>
      <Toggle label="Still playing" hint="Turn off to withdraw them. Their scores stay." checked={x.status === 'active'} onChange={(on) => setX({ ...x, status: on ? 'active' : 'withdrawn' })} />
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
