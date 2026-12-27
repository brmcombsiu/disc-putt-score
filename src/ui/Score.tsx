import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cardResult, isFieldContest, judge, sideName, slotKey, type AttemptBody, type Outcome, type Turn } from '../engine'
import { useLibrary } from '../store/library'
import { Icon, Sheet } from './components'
import { CorrectSheet, Scorecard, type CellPick } from './Scorecard'
import { SyncChip, type EventProps } from './Event'
import { roundName } from './describe'
import { cue, freshTap, useWakeLock } from './feedback'
import { useUnsaved } from './offline'
import { canAdjust, PointsSheet } from './Points'
import { back, go } from './router'

export function Score({ live, snap, p, base, cardId, alert }: EventProps & { cardId: string; alert: ReactNode }) {
  const { settings } = useLibrary()
  // Jumping to a player lasts for this station only; then normal order resumes.
  const [prefer, setPrefer] = useState<{ playerId: string; round: number; unitId: string } | null>(null)
  const [fault, setFault] = useState(false)
  const [sheet, setSheet] = useState(false)
  const [points, setPoints] = useState(false)
  const [cell, setCell] = useState<CellPick | null>(null)
  const [last, setLast] = useState('')
  useWakeLock(settings.keepAwake)

  const card = p.cards.find((c) => c.id === cardId)
  const usual = card ? p.results.get(card.id) : undefined
  const jumped = !!prefer && usual?.next?.round === prefer.round && usual.next.unitId === prefer.unitId
  useUnsaved(fault || jumped)
  const result = card && usual ? (jumped ? cardResult(p.folded, p.config, p.sides, card, prefer.playerId) : usual) : null
  const done = !!result?.done
  const wasDone = useRef(done)
  useEffect(() => {
    if (done && !wasDone.current) cue('done')
    wasDone.current = done
  }, [done])

  if (!card || !result) return <main className="page"><p className="empty">That card was removed.</p><button className="btn" onClick={() => go(base, true)}>Back to cards</button></main>

  const { config } = p
  const field = isFieldContest(config.contest)
  const turn = result.next
  const name = (id: string) => p.folded.players.get(id)?.name ?? '?'
  const unit = turn ? config.structure.units.find((u) => u.id === turn.unitId) : undefined
  const attempts = (t: Turn) => Array.from({ length: t.attempt }, (_, attempt) => p.folded.attempts.get(slotKey(config, { cardId, playerId: t.playerId, round: t.round, unitId: t.unitId, attempt })))
  /** What a side has thrown so far at the station being scored. */
  const puttsHere = (playerIds: readonly string[]) => !turn ? [] : playerIds.flatMap((playerId) => Array.from({ length: turn.attemptsInUnit }, (_, attempt) => p.folded.attempts.get(slotKey(config, { cardId, playerId, round: turn.round, unitId: turn.unitId, attempt }))?.outcome).filter((o) => o !== undefined))
  const party = config.contest.kind === 'elimination' || config.contest.kind === 'progression'
  const sweepable = !!turn && !party && (config.scorer.kind === 'points' || config.scorer.kind === 'table') && turn.attemptsInUnit - turn.attempt > 1
  const left = turn ? turn.attemptsInUnit - turn.attempt : 0
  const readOnly = !(snap.canScore || snap.myCards.has(cardId)) || p.folded.finalized
  const cardPlayers = card.sideIds.flatMap((s) => p.sides.get(s)?.playerIds ?? [])

  const tap = (outcome: Outcome, count = 1) => {
    if (!turn || readOnly || !freshTap()) return
    live.recordPutt(cardId, turn, outcome, fault, count)
    cue(count > 1 ? 'sweep' : outcome)
    setLast(`${name(turn.playerId)}: ${count > 1 ? `${count} makes` : outcome}${fault ? ', foot fault' : ''}`)
    setFault(false)
    if (config.structure.turnOrder === 'attempt' || party) setPrefer(null)
  }
  const undoable = live.lastTap(cardId)
  const undoBody = undoable?.body as AttemptBody | undefined
  const undo = () => {
    if (!live.undo(cardId)) return
    cue('undo')
    setLast('Undone')
    // Go back to whoever's putt was removed.
    if (undoBody) setPrefer({ playerId: undoBody.playerId, round: undoBody.round, unitId: undoBody.unitId })
  }

  // Which units this card has finished, for the strip at the top.
  const strip = !party && config.contest.kind !== 'race' ? (result.lines[0]?.cells ?? []).map((_, i) => ({ cell: result.lines[0]?.cells[i], done: result.lines.every((l) => l.cells[i]?.complete) })) : []
  const rounds = config.structure.rounds

  return (
    <main className={`score side-${settings.buttonSide}`}>
      <header className="score-top">
        <button className="icon-btn" onClick={() => back(base)} aria-label="Back to the event"><Icon name="back" /></button>
        <h1 tabIndex={-1}>{card.label}</h1>
        <button className="btn small" onClick={() => setSheet(true)}>Scorecard</button>
        <SyncChip snap={snap} base={base} />
      </header>
      {alert}
      <div className="score-info">
        {strip.length > 1 && (
          <div className="strip" aria-hidden="true">
            {strip.map((s, i) => <span key={i} className={`${s.done ? 'done' : ''} ${i && s.cell && s.cell.round !== strip[i - 1]?.cell?.round ? 'turn' : ''} ${turn && s.cell?.unitId === turn.unitId && s.cell.round === turn.round ? 'now' : ''}`} />)}
          </div>
        )}
        {turn ? (
          <div className="now" key={`${turn.playerId}${turn.round}${turn.unitId}`}>
            <p className="now-where">
              <strong>{turn.unitLabel}</strong>
              {turn.distanceFt !== undefined && <span className="feet">{turn.distanceFt} ft</span>}
              {unit && unit.multiplier !== 1 && !party && <span className="mult">×{unit.multiplier}</span>}
              {rounds > 1 && !party && <span>{roundName(config, turn.round)}</span>}
              {config.contest.kind === 'race' && <span>Inning {turn.round * config.structure.units.length + 1}</span>}
            </p>
            <p className="now-player">{name(turn.playerId)}</p>
            <p className="now-prompt">{turn.prompt ?? (field ? `Putt ${turn.attempt + 1} of ${config.scorer.kind === 'strokes' ? `up to ${turn.attemptsInUnit}` : turn.attemptsInUnit}` : result.headline)}</p>
            <div className="pips" role="img" aria-label={`${turn.attempt} of ${turn.attemptsInUnit} putts entered`}>
              {attempts(turn).map((a, i) => { const j = a && judge(config, a); return <span key={i} className={`pip ${a?.outcome ?? ''} ${j?.fault ? 'fault' : ''}`} /> })}
              {Array.from({ length: left }, (_, i) => <span key={`n${i}`} className={`pip ${i === 0 ? 'next' : ''}`} />)}
            </div>
          </div>
        ) : (
          <div className="now finished">
            <p className="now-player">{result.done && !field ? result.headline : 'Card complete'}</p>
            <div className="actions">
              <button className="btn primary" onClick={() => go(`${base}/board`)}>See the board</button>
              <button className="btn" onClick={() => go(base)}>Other cards</button>
            </div>
          </div>
        )}
        <ul className="players">
          {result.lines.map((l) => {
            const side = p.sides.get(l.sideId)
            const current = l.sideId === turn?.sideId
            // Party games set their own order; elsewhere anyone can be scored next.
            const choices = side?.playerIds.filter((x) => p.folded.players.get(x)?.status !== 'withdrawn') ?? []
            const pick = choices.find((x) => x !== turn?.playerId) ?? choices[0]
            return (
              <li key={l.sideId} className={`${current ? 'current' : ''} ${l.out ? 'out' : ''}`}>
                <button disabled={!turn || readOnly || !pick} onClick={() => { if (turn && pick) setPrefer({ playerId: pick, round: turn.round, unitId: turn.unitId }) }}>
                  <span className="grow">{sideName(p.folded, side)}</span>
                  {l.sub && !field && <span className="player-sub">{l.sub}</span>}
                  {field && turn && turn.attemptsInUnit <= 6 && <span className="player-putts" aria-hidden="true">{puttsHere(side?.playerIds ?? []).map((outcome, i) => <span key={i} className={outcome} />)}</span>}
                  <span className="player-score">{l.display}</span>
                  <span className="sr">{current ? 'Putting now' : 'Score them next'}</span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      <div className="pad">
        <p className="sr" role="status">{last}</p>
        {readOnly ? (
          <p className="pad-note">{p.folded.finalized ? 'Results are final. Reopen the event in Manage to change scores.' : snap.me ? 'You can score your own card. This one belongs to someone else.' : 'You’re watching. Enter the scorer code under Share to help score.'}</p>
        ) : (
          <>
            {turn && (config.outcomes.metalEnabled || config.outcomes.fault !== 'none' || sweepable) && (
              <div className="pad-row">
                {config.outcomes.fault !== 'none' && <button className={`tap fault ${fault ? 'on' : ''}`} aria-pressed={fault} onClick={() => setFault(!fault)}>Foot fault</button>}
                {config.outcomes.metalEnabled && <button className="tap metal" onClick={() => tap('metal')}>Metal</button>}
                {sweepable && <button className="tap sweep" onClick={() => tap('make', left)} disabled={fault}>{turn.attempt === 0 ? 'Sweep' : `Make last ${left}`}</button>}
              </div>
            )}
            {turn && <div className="pad-main"><button className="tap miss" onClick={() => tap('miss')}>Miss</button><button className="tap make" onClick={() => tap('make')}>Make</button></div>}
            <button className="tap undo" onClick={undo} disabled={!undoable}><Icon name="undo" size={20} />{undoBody ? `Undo ${name(undoBody.playerId)}’s ${undoBody.batch ? 'sweep' : undoBody.outcome}` : 'Nothing to undo'}</button>
          </>
        )}
      </div>
      {sheet && <Sheet title={card.label} onClose={() => setSheet(false)}><Scorecard p={p} result={result} onPick={readOnly ? undefined : (c) => { setSheet(false); setCell(c) }} />{!readOnly && <p className="hint">Tap a score to correct it.</p>}{!readOnly && canAdjust(p) && <button className="btn" onClick={() => { setSheet(false); setPoints(true) }}>Extra points or penalty</button>}</Sheet>}
      {points && <PointsSheet live={live} p={p} playerIds={cardPlayers} cardId={cardId} all={snap.canScore} onClose={() => setPoints(false)} />}
      {cell && <CorrectSheet live={live} p={p} pick={cell} onClose={() => setCell(null)} />}
    </main>
  )
}
