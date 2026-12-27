import { useState } from 'react'
import { allPayouts, money, paidEntries, sideDivision, sideName, suggestPercents, type DivisionPayout, type PayoutConfig, type Standing } from '../engine'
import { csv, shareFile } from '../sync/share'
import { placeText } from './Board'
import { attempt, Field, NumberField, say, Sheet, Toggle } from './components'
import type { EventProps } from './Event'
import { go } from './router'
import { fileName } from './Share'

export function Finish({ live, snap, p, base }: EventProps) {
  const { folded } = p
  const [editing, setEditing] = useState(false)
  const [tie, setTie] = useState<string[] | null>(null)
  const [order, setOrder] = useState<string[]>([])
  const canEdit = snap.canScore && !folded.finalized
  const [checking, setChecking] = useState(false)
  const unfinished = p.cards.filter((c) => c.sideIds.length > 0 && !p.results.get(c.id)?.done)
  const absent = p.standings.filter((s) => !s.started && !s.withdrawn)
  const undecided = !!p.bracket && !p.bracket.champion
  const doubts = unfinished.length > 0 || absent.length > 0 || folded.conflicts.length > 0 || undecided
  const name = (id: string) => sideName(folded, p.sides.get(id))
  const champion = p.bracket?.champion
  const divisionOf = (s: Standing) => sideDivision(folded, p.sides.get(s.sideId))
  const divisions = [...new Set(p.standings.map(divisionOf))].sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b))
  const payouts = folded.payout ? allPayouts(p.standings, folded.payout, divisionOf) : []
  const split = folded.payout?.divisions
  const unpaid = split ? divisions.filter((d) => !split.some((x) => x.name === d)) : []
  const finalize = () => { live.append([{ t: 'finalized' }]); say(folded.meta.season ? `Final. Added to ${folded.meta.season.name}.` : 'Results are final.') }
  return (
    <>
      <h2>{folded.finalized ? 'Final results' : 'Finish up'}</h2>
      {champion && <p className="champion">{name(champion)} <span>wins the bracket</span></p>}
      <ol className="standings">{p.standings.slice(0, 60).map((s) => <li key={s.sideId} className={s.place === 1 && s.started && !s.withdrawn ? 'lead' : ''}><div><span className="place">{!s.started && !s.withdrawn ? '–' : placeText(s)}</span><span className="who"><span>{s.name}</span>{(s.decidedBy || (!s.started && !s.withdrawn)) && <span className="who-sub">{s.started || s.withdrawn ? s.decidedBy : 'no putts'}</span>}</span><span className="total">{s.display}</span></div></li>)}</ol>

      {p.openTies.length > 0 && canEdit && (
        <section aria-labelledby="h-ties">
          <h2 id="h-ties">Ties to settle</h2>
          {p.openTies.map((t) => <div key={t.join()} className="row"><span className="grow">{t.map(name).join(', ')}</span><button className="btn small" onClick={() => { setOrder([]); setTie(t) }}>Enter putt-off</button></div>)}
          <p className="hint">Or leave them tied. Ties share prize money and season points.</p>
        </section>
      )}

      <section aria-labelledby="h-pay">
        <h2 id="h-pay">Payouts</h2>
        {payouts.map((payout) => (
          <div key={payout.name}>
            {split && <h3>{payout.name || NO_DIVISION}</h3>}
            <p>{money(payout.purseCents)} purse from {payout.entries} {payout.entries === 1 ? 'entry' : 'entries'}{payout.clubCents ? `, ${money(payout.clubCents)} to the club` : ''}.</p>
            <ul className="payouts">{payout.lines.map((l) => <li key={l.sideId}><span className="place">{l.place}</span><span className="grow">{l.name}</span><strong>{money(l.cents)}</strong></li>)}</ul>
          </div>
        ))}
        {!payouts.length && <p>Work out prize money from a buy-in. Nothing is charged or sent.</p>}
        {unpaid.length > 0 && <p className="alert">No purse is set for {unpaid.map((d) => d || 'players with no division').join(', ')}.{canEdit ? ' Change payouts to add one.' : ''}</p>}
        {canEdit && <button className="btn" onClick={() => setEditing(true)}>{payouts.length ? 'Change payouts' : 'Set up payouts'}</button>}
      </section>

      {folded.meta.season && folded.finalized && <button className="btn primary big" onClick={() => go(`/season/${folded.meta.season?.id}`)}>Season standings</button>}
      <div className="actions">
        <button className="btn" onClick={() => go(`${base}/share`)}>Share results</button>
        <button className="btn" onClick={() => attempt(shareFile(fileName(folded.meta.name, 'csv'), csv(p), 'text/csv'))}>Export spreadsheet</button>
      </div>

      {snap.canScore && !folded.finalized && (
        <div className="finalize">
          {folded.conflicts.length > 0 && <p className="alert">Scorers still disagree on {folded.conflicts.length === 1 ? 'a putt' : `${folded.conflicts.length} putts`}. <button className="link" onClick={() => go(`${base}/review`)}>Review</button></p>}
          {unfinished.length > 0 && <p className="note">{unfinished.length === 1 ? '1 card isn’t finished.' : `${unfinished.length} cards aren’t finished.`}</p>}
          <button className="btn primary big" onClick={() => (doubts ? setChecking(true) : finalize())}>Make results final</button>
        </div>
      )}
      {folded.finalized && folded.lateEntries > 0 && <p className="alert">{folded.lateEntries} {folded.lateEntries === 1 ? 'score' : 'scores'} arrived after results were made final. They’re included above; check nothing moved.</p>}
      {snap.canScore && folded.finalized && <button className="btn quiet" onClick={() => live.append([{ t: 'reopened', reason: '' }])}>Reopen for changes</button>}

      {checking && (
        <Sheet title="Check before it’s final" onClose={() => setChecking(false)}>
          {unfinished.length > 0 && <><h3>{unfinished.length === 1 ? 'A card isn’t finished' : `${unfinished.length} cards aren’t finished`}</h3><div className="list">{unfinished.map((c) => <button key={c.id} className="format-row slim" onClick={() => go(`${base}/score/${c.id}`)}><span className="grow"><strong>{c.label}</strong><span>{c.sideIds.map(name).join(', ')}</span></span><span className="hint">{Math.round((p.results.get(c.id)?.progress ?? 0) * 100)}%</span></button>)}</div></>}
          {absent.length > 0 && <><h3>No putts entered</h3><p>{absent.map((s) => s.name).join(', ')}. They won’t count for payouts or season points.</p></>}
          {folded.conflicts.length > 0 && <><h3>Scorers disagree</h3><p>{folded.conflicts.length === 1 ? 'One putt has' : `${folded.conflicts.length} putts have`} two different scores. The later one counts for now.</p><button className="btn" onClick={() => go(`${base}/review`)}>Review</button></>}
          {undecided && <><h3>The bracket has no winner yet</h3><p>Some matches still need a result.</p></>}
          <button className="btn primary big" onClick={() => setChecking(false)}>Go back</button>
          <button className="btn quiet" onClick={() => { setChecking(false); finalize() }}>Make final anyway</button>
        </Sheet>
      )}
      {tie && (
        <Sheet title="Putt-off order" onClose={() => setTie(null)}>
          <p>Tap the winner first, then the rest in order.</p>
          <div className="list">{tie.map((id) => { const i = order.indexOf(id); return <button key={id} className="format-row" aria-pressed={i >= 0} onClick={() => setOrder(i >= 0 ? order.filter((x) => x !== id) : [...order, id])}><span className="grow"><strong>{name(id)}</strong></span>{i >= 0 && <span className="place">{i + 1}</span>}</button> })}</div>
          <button className="btn primary big" disabled={order.length < tie.length - 1} onClick={() => { live.append([{ t: 'tiebreak', sideIds: [...order, ...tie.filter((x) => !order.includes(x))] }]); setTie(null) }}>Save order</button>
        </Sheet>
      )}
      {editing && <PayoutSheet initial={folded.payout} entries={paidEntries(p.standings)} divisions={divisions.map((d) => { const all = p.standings.filter((s) => divisionOf(s) === d); return { name: d, entries: paidEntries(p.standings) === p.standings.length ? all.length : all.filter((s) => s.started).length } })} onClose={() => setEditing(false)} onSave={(payout) => { live.append([{ t: 'payout', payout }]); setEditing(false) }} />}
    </>
  )
}

const NO_DIVISION = 'No division'
type Purse = Omit<DivisionPayout, 'name'>
interface Draft { buyIn: number; fee: number; added: number; text: string }

const toDraft = (x: Purse | undefined, entries: number): Draft => ({ buyIn: (x?.buyInCents ?? 500) / 100, fee: (x?.feeCents ?? 0) / 100, added: (x?.addedCents ?? 0) / 100, text: (x?.percents ?? suggestPercents(entries)).join(', ') })
function readDraft(d: Draft): { purse: Purse; problem: string } {
  const percents = d.text.split(/[\s,%]+/).filter(Boolean).map(Number)
  const total = percents.reduce((a, b) => a + b, 0)
  const [buyInCents = 0, feeCents = 0, addedCents = 0] = [d.buyIn, d.fee, d.added].map((n) => Math.round(n * 100))
  const problem = d.fee > d.buyIn ? 'The club can’t keep more than the buy-in.'
    : ![buyInCents, feeCents, addedCents].every((n) => Number.isInteger(n) && n >= 0) || !percents.every((n) => n >= 0) ? 'Fill in every amount with a number.'
    : Math.abs(total - 100) >= 0.01 ? `Percents add up to ${Math.round(total * 100) / 100}. They need to total 100.` : ''
  return { purse: { buyInCents, feeCents, addedCents, percents }, problem }
}

function PurseFields({ draft, entries, onChange }: { draft: Draft; entries: number; onChange: (d: Draft) => void }) {
  const { problem } = readDraft(draft)
  return (
    <>
      <div className="grid"><NumberField label="Buy-in ($)" value={draft.buyIn} onChange={(buyIn) => onChange({ ...draft, buyIn })} /><NumberField label="Club fee ($)" value={draft.fee} onChange={(fee) => onChange({ ...draft, fee })} /><NumberField label="Added ($)" value={draft.added} onChange={(added) => onChange({ ...draft, added })} /></div>
      <Field label="Percent by place" hint={`Suggested for ${entries}: ${suggestPercents(entries).join(', ')}`}><input inputMode="text" value={draft.text} onChange={(e) => onChange({ ...draft, text: e.target.value })} /></Field>
      {problem && <p className="alert">{problem}</p>}
    </>
  )
}

function PayoutSheet({ initial, entries, divisions, onClose, onSave }: { initial: PayoutConfig | null; entries: number; divisions: { name: string; entries: number }[]; onClose: () => void; onSave: (c: PayoutConfig) => void }) {
  const [split, setSplit] = useState(!!initial?.divisions?.length)
  const [one, setOne] = useState(() => toDraft(initial ?? undefined, entries))
  const [each, setEach] = useState(() => divisions.map((d) => {
    const old = initial?.divisions?.find((x) => x.name === d.name)
    // A division's first draft starts from the shared buy-in, but its own size decides the places paid.
    return { ...d, draft: toDraft(old ?? (initial ? { ...initial, addedCents: 0, percents: suggestPercents(d.entries) } : undefined), d.entries) }
  }))
  const shown = split ? each.map((x) => x.draft) : [one]
  const save = () => {
    const base = readDraft(one).problem ? readDraft(toDraft(undefined, entries)).purse : readDraft(one).purse
    onSave(split ? { ...base, divisions: each.map((x) => ({ name: x.name, ...readDraft(x.draft).purse })) } : base)
  }
  return (
    <Sheet title="Payouts" onClose={onClose}>
      {(divisions.length > 1 || split) && <Toggle label="A purse for each division" hint="Each division has its own buy-in and places." checked={split} onChange={setSplit} />}
      {split ? each.map((x, i) => (
        <section key={x.name} role="group" aria-label={x.name || NO_DIVISION}>
          <h3>{x.name || NO_DIVISION} <span className="count">{x.entries}</span></h3>
          <PurseFields draft={x.draft} entries={x.entries} onChange={(draft) => setEach(each.map((y, j) => (j === i ? { ...y, draft } : y)))} />
        </section>
      )) : <PurseFields draft={one} entries={entries} onChange={setOne} />}
      <button className="btn primary big" disabled={shown.some((d) => !!readDraft(d).problem)} onClick={save}>Save payouts</button>
    </Sheet>
  )
}
