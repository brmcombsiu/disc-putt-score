import { useState } from 'react'
import { sideName, type LogEvent } from '../engine'
import { describeEntry } from './describe'
import type { EventProps } from './Event'
import { say } from './components'

type Filter = 'all' | 'changes'
const isChange = (e: LogEvent) => e.body.t === 'void' || (e.body.t === 'attempt' && !!e.body.replaces?.length) || ['config', 'tiebreak', 'bracket-result', 'finalized', 'reopened', 'note', 'adjust', 'grant'].includes(e.body.t)

export function Review({ live, snap, p }: EventProps) {
  const [filter, setFilter] = useState<Filter>('all')
  const [show, setShow] = useState(60)
  const byId = new Map(snap.events.map((e) => [e.id, e]))
  const list = snap.events.filter((e) => filter === 'all' || isChange(e)).reverse()
  const canFix = snap.canScore && !p.folded.finalized
  return (
    <>
      {p.folded.conflicts.length > 0 && (
        <section aria-labelledby="h-conf">
          <h2 id="h-conf">Scorers disagree</h2>
          <p>The later entry counts until someone picks.</p>
          {p.folded.conflicts.map((c) => {
            const unit = p.config.structure.units.find((u) => u.id === c.slot.unitId)?.label ?? ''
            const side = [...p.sides.values()].find((s) => s.playerIds.includes(c.slot.playerId))
            return (
              <div key={c.key} className="conflict-box">
                <p><strong>{p.folded.players.get(c.slot.playerId)?.name ?? sideName(p.folded, side)}</strong>, {unit}, putt {c.slot.attempt + 1}</p>
                <div className="actions">
                  {c.candidates.map((e) => (
                    <button key={e.id} className={`btn ${e.id === c.winner ? 'primary' : ''}`} disabled={!canFix} onClick={() => { live.correct(c.slot, e.body.outcome, !!e.body.fault, `Picked ${e.by}’s entry`); say('Settled.') }}>
                      {e.body.outcome}{e.body.fault ? ', fault' : ''} ({e.by})
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
        </section>
      )}
      <section aria-labelledby="h-hist">
        <h2 id="h-hist">History</h2>
        <div className="chips" role="group" aria-label="Show">
          {([['all', 'Everything'], ['changes', 'Changes and undos']] as const).map(([v, t]) => <button key={v} className={`chip ${filter === v ? 'on' : ''}`} aria-pressed={filter === v} onClick={() => setFilter(v)}>{t}</button>)}
        </div>
        <ol className="history">
          {list.slice(0, show).map((e) => (
            <li key={e.id} className={p.folded.voided.has(e.id) || p.folded.denied.has(e.id) ? 'voided' : ''}>
              <span>{describeEntry(e, p, byId)}</span>
              <span className="hint">{new Date(e.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, {e.by}{p.folded.voided.has(e.id) ? ', undone' : ''}{p.folded.denied.has(e.id) ? ', not allowed so it doesn’t count' : ''}</span>
            </li>
          ))}
        </ol>
        {!list.length && <p className="empty">No corrections, undos or rule changes.</p>}
        {list.length > show && <button className="btn" onClick={() => setShow(show + 200)}>Show more</button>}
      </section>
    </>
  )
}
