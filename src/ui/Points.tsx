import { useState } from 'react'
import type { Projection } from '../engine'
import type { LiveEvent } from '../store/live'
import { Choice, Field, say, Sheet, Stepper } from './components'

const signed = (n: number) => (n > 0 ? `+${n}` : `−${Math.abs(n)}`)

/** Only whole-field totals have a score that points can be added to. */
export const canAdjust = (p: Projection) => p.config.contest.kind === 'total' && !p.folded.finalized

/** Bonus points or penalties that don't come from a putt. */
export function PointsSheet({ live, p, playerIds, cardId, all = true, onClose }: { live: LiveEvent; p: Projection; playerIds: string[]; cardId?: string | undefined; /** False on a player's own phone, which can't take back what the organizer gave elsewhere. */ all?: boolean; onClose: () => void }) {
  const strokes = p.config.scorer.kind === 'strokes'
  const [who, setWho] = useState(playerIds[0] ?? '')
  const [kind, setKind] = useState<'bonus' | 'penalty'>('penalty')
  const [n, setN] = useState(1)
  const [reason, setReason] = useState('')
  const name = (id: string) => p.folded.players.get(id)?.name ?? '?'
  const unit = strokes ? 'stroke' : 'point'
  // A penalty adds strokes but takes points away.
  const points = (kind === 'penalty') === strokes ? n : -n
  const given = p.folded.adjusts.filter((a) => playerIds.includes(a.playerId))
  return (
    <Sheet title={strokes ? 'Penalties and bonuses' : 'Extra points and penalties'} onClose={onClose}>
      {playerIds.length > 1 && <Field label="Player"><select value={who} onChange={(e) => setWho(e.target.value)}>{playerIds.map((id) => <option key={id} value={id}>{name(id)}</option>)}</select></Field>}
      <Choice label="Give" value={kind} options={[['penalty', 'Penalty'], ['bonus', strokes ? 'Bonus' : 'Extra points']]} onChange={setKind} />
      <Stepper label={strokes ? 'Strokes' : 'Points'} value={n} min={1} max={50} onChange={setN} />
      <Field label="Reason (optional)" hint="Shown in the history."><input value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} /></Field>
      <button className="btn primary big" onClick={() => {
        live.append([{ t: 'adjust', playerId: who, points, reason: reason.trim(), ...(cardId ? { cardId } : {}) }])
        say(`${name(who)}: ${signed(points)}.`)
        onClose()
      }}>{signed(points)} {unit}{n === 1 ? '' : 's'} for {name(who)}</button>
      {given.length > 0 && (
        <section aria-labelledby="h-given">
          <h3 id="h-given">Already given</h3>
          {given.map((a) => <div key={a.eventId} className="row"><span className="grow">{name(a.playerId)} {signed(a.points)}{a.reason ? `, ${a.reason}` : ''}</span>{(all || a.cardId === cardId) && <button className="btn small quiet" onClick={() => live.append([{ t: 'void', targets: [a.eventId] }])} aria-label={`Remove ${signed(a.points)} from ${name(a.playerId)}`}>Remove</button>}</div>)}
        </section>
      )}
    </Sheet>
  )
}
