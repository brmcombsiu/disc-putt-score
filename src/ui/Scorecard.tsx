import { Fragment, useState } from 'react'
import { isFieldContest, maxAttempts, sideName, slotKey, type CardResult, type Cell, type Outcome, type Projection } from '../engine'
import type { LiveEvent } from '../store/live'
import { Choice, Field, say, Sheet, Toggle } from './components'
import { roundName } from './describe'

export interface CellPick { cardId: string; sideId: string; cell: Cell }

/** Units down the side, players across: reads on a phone without sideways scrolling for a normal card. */
export function Scorecard({ p, result, onPick }: { p: Projection; result: CardResult; onPick?: ((c: CellPick) => void) | undefined }) {
  const n = Math.max(0, ...result.lines.map((l) => l.cells.length))
  const party = p.config.contest.kind === 'elimination' || p.config.contest.kind === 'progression'
  // Knocked-out players have no cell for later shots, so line cells up by step.
  const steps = Array.from({ length: n ? Math.max(...result.lines.flatMap((l) => l.cells.map((c) => c.step))) + 1 : 0 }, (_, i) => i)
  const used = party ? steps : steps.filter((i) => isFieldContest(p.config.contest) || result.lines.some((l) => l.cells.find((c) => c.step === i)?.thrown))
  const label = (i: number) => {
    const c = result.lines.flatMap((l) => l.cells).find((x) => x.step === i)
    if (!c) return ''
    if (p.config.contest.kind === 'race') return `Inning ${i + 1}`
    return p.config.structure.rounds > 1 && !party ? `R${c.round + 1} ${c.label}` : c.label
  }
  // Named rounds get a heading each; the rest keep "R1" on every line.
  const named = !!p.config.structure.roundNames?.some(Boolean) && isFieldContest(p.config.contest)
  const roundAt = (i: number | undefined) => (i === undefined ? undefined : result.lines.flatMap((l) => l.cells).find((x) => x.step === i)?.round)
  /** A line's cells with putts in them, for the round that step `i` is in. */
  const thrownIn = (l: CardResult['lines'][number], i: number) => l.cells.filter((c) => c.round === roundAt(i) && c.thrown)
  if (!used.length) return <p className="empty">No putts yet.</p>
  return (
    <div className="scroll-x">
      <table className="scorecard">
        <thead><tr><td />{result.lines.map((l) => <th key={l.sideId} scope="col">{sideName(p.folded, p.sides.get(l.sideId))}</th>)}</tr></thead>
        <tbody>
          {used.map((i, at) => (
            <Fragment key={i}>
            {named && roundAt(i) !== roundAt(used[at - 1]) && <tr className="round"><th scope="colgroup" colSpan={result.lines.length + 1}>{roundName(p.config, roundAt(i) ?? 0)}</th></tr>}
            <tr>
              <th scope="row">{named ? label(i).replace(/^R\d+ /, '') : label(i)}</th>
              {result.lines.map((l) => {
                const c = l.cells.find((x) => x.step === i)
                const conflict = !!c && p.folded.conflicts.some((k) => k.slot.round === c.round && k.slot.unitId === c.unitId && p.sides.get(l.sideId)?.playerIds.includes(k.slot.playerId))
                return <td key={l.sideId} className={conflict ? 'conflict' : ''}>{c?.thrown ? (onPick ? <button onClick={() => onPick({ cardId: result.cardId, sideId: l.sideId, cell: c })} aria-label={`Correct ${label(i)}, ${c.text}`}>{c.text}</button> : c.text) : <span className="dim">·</span>}</td>
              })}
            </tr>
            {named && roundAt(i) !== roundAt(used[at + 1]) && result.lines.some((l) => thrownIn(l, i).length) && (
              <tr className="subtotal"><th scope="row">Round total</th>{result.lines.map((l) => <td key={l.sideId}>{thrownIn(l, i).length ? +thrownIn(l, i).reduce((sum, c) => sum + c.points, 0).toFixed(2) : <span className="dim">·</span>}</td>)}</tr>
            )}
            </Fragment>
          ))}
        </tbody>
        <tfoot>{result.lines.some((l) => l.extra) && <tr><th scope="row">Extra</th>{result.lines.map((l) => <td key={l.sideId}>{l.extra ? `${l.extra > 0 ? '+' : ''}${l.extra}` : <span className="dim">·</span>}</td>)}</tr>}<tr><th scope="row">{isFieldContest(p.config.contest) ? 'Total' : 'Now'}</th>{result.lines.map((l) => <td key={l.sideId}><strong>{l.display}</strong></td>)}</tr></tfoot>
      </table>
    </div>
  )
}

interface Edit { outcome: Outcome; fault: boolean }

export function CorrectSheet({ live, p, pick, onClose }: { live: LiveEvent; p: Projection; pick: CellPick; onClose: () => void }) {
  const { config } = p
  const slots = (p.sides.get(pick.sideId)?.playerIds ?? []).flatMap((playerId) => {
    const step = { step: 0, round: pick.cell.round, unit: config.structure.units.find((u) => u.id === pick.cell.unitId) ?? { id: '', label: '', multiplier: 1, attempts: 50 }, lastOfRound: true }
    const list = []
    for (let attempt = 0; attempt < Math.max(3, config.contest.kind === 'progression' ? 50 : maxAttempts(config, step)); attempt++) {
      const slot = { cardId: pick.cardId, playerId, round: pick.cell.round, unitId: pick.cell.unitId, attempt }
      const now = p.folded.attempts.get(slotKey(config, slot))
      if (now) list.push({ slot, now, key: slotKey(config, slot) })
    }
    return list
  })
  const [edits, setEdits] = useState<Record<string, Edit>>({})
  const [reason, setReason] = useState('')
  const changed = slots.filter((s) => { const e = edits[s.key]; return e && (e.outcome !== s.now.outcome || e.fault !== s.now.fault) })
  const options: [Outcome, string][] = [['make', 'Make'], ['miss', 'Miss'], ...(config.outcomes.metalEnabled ? [['metal', 'Metal'] as [Outcome, string]] : [])]
  return (
    <Sheet title={`Correct ${config.structure.rounds > 1 && config.structure.roundNames?.some(Boolean) ? `${roundName(config, pick.cell.round)}, ` : ''}${pick.cell.label}`} onClose={onClose}>
      {slots.map((s) => {
        const e = edits[s.key] ?? { outcome: s.now.outcome, fault: s.now.fault }
        const set = (x: Partial<Edit>) => setEdits((m) => ({ ...m, [s.key]: { ...e, ...x } }))
        return (
          <div key={s.key} className="correct">
            <Choice label={`${p.folded.players.get(s.slot.playerId)?.name ?? ''}, putt ${s.slot.attempt + 1}`} value={e.outcome} options={options} onChange={(outcome) => set({ outcome })} />
            {config.outcomes.fault !== 'none' && <Toggle label="Foot fault" checked={e.fault} onChange={(fault) => set({ fault })} />}
          </div>
        )
      })}
      <Field label="Reason (optional)"><input value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} /></Field>
      <button className="btn primary big" disabled={!changed.length} onClick={() => {
        for (const s of changed) { const e = edits[s.key]; if (e) live.correct(s.slot, e.outcome, e.fault, reason.trim()) }
        say('Corrected. The original is kept in the history.')
        onClose()
      }}>Save correction</button>
    </Sheet>
  )
}
