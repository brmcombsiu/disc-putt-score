import { useState } from 'react'
import { computePayouts, money, sideName, suggestPercents, type PayoutConfig } from '../engine'
import { csv, shareFile } from '../sync/share'
import { placeText } from './Board'
import { attempt, Field, NumberField, say, Sheet } from './components'
import type { EventProps } from './Event'
import { go } from './router'
import { fileName } from './Share'

export function Finish({ live, snap, p, base }: EventProps) {
  const { folded } = p
  const [editing, setEditing] = useState(false)
  const [tie, setTie] = useState<string[] | null>(null)
  const [order, setOrder] = useState<string[]>([])
  const canEdit = snap.canScore && !folded.finalized
  const unfinished = [...p.results.values()].filter((r) => !r.done).length
  const name = (id: string) => sideName(folded, p.sides.get(id))
  const champion = p.bracket?.champion
  const payout = folded.payout ? computePayouts(p.standings, folded.payout) : null
  return (
    <>
      <h2>{folded.finalized ? 'Final results' : 'Finish up'}</h2>
      {champion && <p className="champion">{name(champion)} <span>wins the bracket</span></p>}
      <ol className="standings">{p.standings.slice(0, 60).map((s) => <li key={s.sideId}><div><span className="place">{placeText(s)}</span><span className="who"><span>{s.name}</span>{s.decidedBy && <span className="who-sub">{s.decidedBy}</span>}</span><span className="total">{s.display}</span></div></li>)}</ol>

      {p.openTies.length > 0 && canEdit && (
        <section aria-labelledby="h-ties">
          <h2 id="h-ties">Ties to settle</h2>
          {p.openTies.map((t) => <div key={t.join()} className="row"><span className="grow">{t.map(name).join(', ')}</span><button className="btn small" onClick={() => { setOrder([]); setTie(t) }}>Enter putt-off</button></div>)}
          <p className="hint">Or leave them tied. Ties share prize money and season points.</p>
        </section>
      )}

      <section aria-labelledby="h-pay">
        <h2 id="h-pay">Payouts</h2>
        {payout && folded.payout ? (
          <>
            <p>{money(payout.purseCents)} purse from {p.standings.length} {p.standings.length === 1 ? 'entry' : 'entries'}{payout.clubCents ? `, ${money(payout.clubCents)} to the club` : ''}.</p>
            <ul className="payouts">{payout.lines.map((l) => <li key={l.sideId}><span className="place">{l.place}</span><span className="grow">{l.name}</span><strong>{money(l.cents)}</strong></li>)}</ul>
          </>
        ) : <p>Work out prize money from a buy-in. Nothing is charged or sent.</p>}
        {canEdit && <button className="btn" onClick={() => setEditing(true)}>{payout ? 'Change payouts' : 'Set up payouts'}</button>}
      </section>

      <div className="actions">
        <button className="btn" onClick={() => go(`${base}/share`)}>Share results</button>
        <button className="btn" onClick={() => attempt(shareFile(fileName(folded.meta.name, 'csv'), csv(p), 'text/csv'))}>Export spreadsheet</button>
      </div>

      {snap.canScore && !folded.finalized && (
        <div className="finalize">
          {folded.conflicts.length > 0 && <p className="alert">Scorers still disagree on {folded.conflicts.length === 1 ? 'a putt' : `${folded.conflicts.length} putts`}. <button className="link" onClick={() => go(`${base}/review`)}>Review</button></p>}
          {unfinished > 0 && <p className="note">{unfinished === 1 ? '1 card isn’t finished.' : `${unfinished} cards aren’t finished.`}</p>}
          <button className="btn primary big" onClick={() => { live.append([{ t: 'finalized' }]); say(folded.meta.season ? `Final. Added to ${folded.meta.season.name}.` : 'Results are final.') }}>Make results final</button>
        </div>
      )}
      {folded.finalized && folded.lateEntries > 0 && <p className="alert">{folded.lateEntries} {folded.lateEntries === 1 ? 'score' : 'scores'} arrived after results were made final. They’re included above; check nothing moved.</p>}
      {snap.canScore && folded.finalized && <button className="btn quiet" onClick={() => live.append([{ t: 'reopened', reason: '' }])}>Reopen for changes</button>}
      {folded.meta.season && folded.finalized && <button className="btn" onClick={() => go(`/season/${folded.meta.season?.id}`)}>Season standings</button>}

      {tie && (
        <Sheet title="Putt-off order" onClose={() => setTie(null)}>
          <p>Tap the winner first, then the rest in order.</p>
          <div className="list">{tie.map((id) => { const i = order.indexOf(id); return <button key={id} className="format-row" aria-pressed={i >= 0} onClick={() => setOrder(i >= 0 ? order.filter((x) => x !== id) : [...order, id])}><span className="grow"><strong>{name(id)}</strong></span>{i >= 0 && <span className="place">{i + 1}</span>}</button> })}</div>
          <button className="btn primary big" disabled={order.length < tie.length - 1} onClick={() => { live.append([{ t: 'tiebreak', sideIds: [...order, ...tie.filter((x) => !order.includes(x))] }]); setTie(null) }}>Save order</button>
        </Sheet>
      )}
      {editing && <PayoutSheet initial={folded.payout} entries={p.standings.length} onClose={() => setEditing(false)} onSave={(payout) => { live.append([{ t: 'payout', payout }]); setEditing(false) }} />}
    </>
  )
}

function PayoutSheet({ initial, entries, onClose, onSave }: { initial: PayoutConfig | null; entries: number; onClose: () => void; onSave: (c: PayoutConfig) => void }) {
  const [buyIn, setBuyIn] = useState((initial?.buyInCents ?? 500) / 100)
  const [fee, setFee] = useState((initial?.feeCents ?? 0) / 100)
  const [added, setAdded] = useState((initial?.addedCents ?? 0) / 100)
  const [text, setText] = useState((initial?.percents ?? suggestPercents(entries)).join(', '))
  const percents = text.split(/[\s,%]+/).filter(Boolean).map(Number)
  const total = percents.reduce((a, b) => a + b, 0)
  const cents = [buyIn, fee, added].map((n) => Math.round(n * 100))
  const ok = cents.every((n) => Number.isInteger(n) && n >= 0) && percents.length > 0 && percents.every((n) => n >= 0) && Math.abs(total - 100) < 0.01 && fee <= buyIn
  return (
    <Sheet title="Payouts" onClose={onClose}>
      <div className="grid"><NumberField label="Buy-in ($)" value={buyIn} onChange={setBuyIn} /><NumberField label="Club keeps ($)" value={fee} onChange={setFee} /><NumberField label="Added ($)" value={added} onChange={setAdded} /></div>
      <Field label="Percent by place" hint={`Suggested for ${entries}: ${suggestPercents(entries).join(', ')}`}><input inputMode="text" value={text} onChange={(e) => setText(e.target.value)} /></Field>
      {!ok && <p className="alert">{fee > buyIn ? 'The club can’t keep more than the buy-in.' : Math.abs(total - 100) >= 0.01 ? `Percents add up to ${Number.isFinite(total) ? Math.round(total * 100) / 100 : '?'}. They need to total 100.` : 'Fill in every amount with a number.'}</p>}
      <button className="btn primary big" disabled={!ok} onClick={() => onSave({ buyInCents: cents[0] ?? 0, feeCents: cents[1] ?? 0, addedCents: cents[2] ?? 0, percents })}>Save payouts</button>
    </Sheet>
  )
}
