import { useState } from 'react'
import { isFieldContest, playerStats, sideName, type Standing } from '../engine'
import { CLOUD } from '../config/site'
import { removeClaim } from '../store/library'
import { randomId } from '../sync/codes'
import { useLibrary } from '../store/library'
import { attempt, Icon, Sheet, say, Field } from './components'
import type { EventProps } from './Event'
import { useWakeLock } from './feedback'
import { back, go } from './router'
import { claim, Follow } from './You'
import { CorrectSheet, Scorecard, type CellPick } from './Scorecard'

export const placeText = (s: Standing) => (s.withdrawn ? 'WD' : `${s.tied ? 'T' : ''}${s.place}`)

function Table({ rows, p, onOpen, unit }: { rows: Standing[]; p: EventProps['p']; onOpen?: (s: Standing) => void; unit: number }) {
  const field = isFieldContest(p.config.contest)
  return (
    <ol className="standings">
      {rows.map((s) => {
        const inner = (
          <>
            <span className="place">{!s.started && !s.withdrawn ? '–' : placeText(s)}</span>
            <span className="who"><span>{s.name}</span><span className="who-sub">{[s.sub, field && !s.complete ? (s.started ? `thru ${s.thru} of ${unit}` : 'not started') : '', s.decidedBy && s.complete ? s.decidedBy : ''].filter(Boolean).join(', ')}</span></span>
            <span className="total">{s.display}</span>
          </>
        )
        return <li key={s.sideId} className={s.place === 1 && s.started && !s.withdrawn ? 'lead' : ''}>{onOpen ? <button onClick={() => onOpen(s)}>{inner}</button> : <div>{inner}</div>}</li>
      })}
    </ol>
  )
}

export function Board({ live, snap, p, base, tv }: EventProps & { tv?: boolean }) {
  const { settings, claims } = useLibrary()
  const [open, setOpen] = useState<string | null>(null)
  const [cell, setCell] = useState<CellPick | null>(null)
  const [division, setDivision] = useState('')
  useWakeLock(!!tv || settings.keepAwake)
  const divisions = [...new Set([...p.folded.players.values()].flatMap((x) => x.division ?? []))].sort()
  const inDivision = (s: Standing) => !division || !!p.sides.get(s.sideId)?.playerIds.some((x) => p.folded.players.get(x)?.division === division)
  const units = p.config.structure.units.length * p.config.structure.rounds
  // Re-placed within the division, keeping ties.
  const shown = p.standings.filter(inDivision).map((s, _i, list) => ({ ...s, place: 1 + list.filter((x) => x.place < s.place).length, tied: list.filter((x) => x.place === s.place).length > 1 }))
  const hasTable = !p.bracket || p.cards.some((c) => !c.bracketMatchId)
  const openCards = [...p.results.values()].filter((r) => r.lines.some((l) => l.sideId === open))
  const canEdit = snap.canScore && !p.folded.finalized

  if (tv)
    return (
      <main className="tv">
        <header><h1 tabIndex={-1}>{p.folded.meta.name}</h1><span>{p.config.name}</span><button className="icon-btn" onClick={() => back(`${base}/board`)} aria-label="Leave big screen"><Icon name="close" /></button></header>
        {hasTable && <div className={`tv-table ${shown.length > 10 ? 'two' : ''}`}><Table rows={shown} p={p} unit={units} /></div>}
        {p.bracket && <BracketView live={live} snap={snap} p={p} base={base} />}
      </main>
    )
  return (
    <>
      {divisions.length > 1 && <div className="chips" role="group" aria-label="Division">{['', ...divisions].map((d) => <button key={d} className={`chip ${d === division ? 'on' : ''}`} aria-pressed={d === division} onClick={() => setDivision(d)}>{d || 'Everyone'}</button>)}</div>}
      {p.bracket && <BracketView live={live} snap={snap} p={p} base={base} />}
      {p.pools.size > 1 ? [...p.pools].map(([name, rows]) => <section key={name} aria-label={name}><h2>{name}</h2><Table rows={rows} p={p} unit={units} onOpen={(s) => setOpen(s.sideId)} /></section>) : hasTable && <Table rows={shown} p={p} unit={units} onOpen={(s) => setOpen(s.sideId)} />}
      {!p.standings.length && <p className="empty">Nobody has checked in yet.</p>}
      {CLOUD && !snap.canScore && snap.record.live && <Follow p={p} eventId={snap.record.id} />}
      <div className="actions"><button className="btn" onClick={() => go(`${base}/board?tv=1`)}>Big screen</button><button className="btn" onClick={() => go(`${base}/finish`)}>{p.folded.finalized ? 'Results and payouts' : 'Finish and payouts'}</button></div>
      {open && (
        <Sheet title={sideName(p.folded, p.sides.get(open))} onClose={() => setOpen(null)}>
          <Stats p={p} sideId={open} />
          {CLOUD && <div className="actions">{p.sides.get(open)?.playerIds.map((id) => {
            const name = p.folded.players.get(id)?.name ?? '?'
            const many = (p.sides.get(open)?.playerIds.length ?? 0) > 1
            return claims.some((c) => c.id === id)
              ? <button key={id} className="btn small quiet" onClick={() => attempt(removeClaim(id), `${name} is no longer you.`)}>{many ? `${name} isn’t me` : 'This isn’t me'}</button>
              : <button key={id} className="btn small" onClick={() => claim(id, name, snap.record.id)}>{many ? `I’m ${name}` : 'This is me'}</button>
          })}</div>}
          {openCards.map((r) => (
            <div key={r.cardId}>
              <h3>{p.cards.find((c) => c.id === r.cardId)?.label}</h3>
              <Scorecard p={p} result={isFieldContest(p.config.contest) ? { ...r, lines: r.lines.filter((l) => l.sideId === open) } : r} onPick={canEdit ? (c) => { setOpen(null); setCell(c) } : undefined} />
            </div>
          ))}
        </Sheet>
      )}
      {cell && <CorrectSheet live={live} p={p} pick={cell} onClose={() => setCell(null)} />}
    </>
  )
}

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '–')

function Stats({ p, sideId }: { p: EventProps['p']; sideId: string }) {
  const stats = playerStats(p.folded, p.config)
  return (
    <>
      {p.sides.get(sideId)?.playerIds.map((id) => {
        const s = stats.get(id)
        if (!s) return null
        return (
          <dl key={id} className="stats">
            {(p.sides.get(sideId)?.playerIds.length ?? 0) > 1 && <h3>{p.folded.players.get(id)?.name}</h3>}
            <div><dt>Made</dt><dd>{s.makes}/{s.thrown}</dd></div><div><dt>Percent</dt><dd>{pct(s.makes, s.thrown)}</dd></div><div><dt>First putt</dt><dd>{pct(s.firstMakes, s.firstThrown)}</dd></div><div><dt>Best run</dt><dd>{s.bestStreak}</dd></div>
          </dl>
        )
      })}
    </>
  )
}

export function BracketView({ live, snap, p, base }: EventProps) {
  const [match, setMatch] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const b = p.bracket
  if (!b) return null
  const name = (id: string | null) => (id === null ? 'Waiting' : id === 'BYE' ? 'Bye' : sideName(p.folded, p.sides.get(id)))
  const m = b.matches.find((x) => x.id === match)
  const cardFor = (id: string) => p.cards.find((c) => c.bracketMatchId === id)
  const groups = [...new Map(b.matches.filter((x) => !x.bye).map((x) => [x.label, b.matches.filter((y) => y.label === x.label && !y.bye)])).entries()]
  // Matches you can play now come first; the rest keep bracket order.
  const canScore = snap.canScore && !p.folded.finalized
  const start = (id: string, sideIds: string[], label: string) => {
    const existing = cardFor(id)
    if (existing) return go(`${base}/score/${existing.id}`)
    const cardId = randomId(8)
    live.append([{ t: 'card', card: { id: cardId, label, sideIds, startUnit: 0, bracketMatchId: id } }])
    go(`${base}/score/${cardId}`)
  }
  return (
    <section className="bracket" aria-label="Bracket">
      {b.champion && <p className="champion">{name(b.champion)} <span>wins the bracket</span></p>}
      {groups.map(([label, list]) => (
        <div key={label}>
          <h2>{label}</h2>
          <div className="list">
            {list.map((x) => (
              <button key={x.id} className={`match ${x.ready ? 'ready' : ''}`} disabled={!x.a || !x.b || !canScore} onClick={() => { setReason(''); setMatch(x.id) }}>
                {[x.a, x.b].map((s, i) => <span key={i} className={x.winner && s === x.winner ? 'won' : x.winner ? 'lost' : ''}>{name(s)}{cardFor(x.id) && s && <b>{p.results.get(cardFor(x.id)?.id ?? '')?.lines.find((l) => l.sideId === s)?.display}</b>}</span>)}
              </button>
            ))}
          </div>
        </div>
      ))}
      {m?.a && m.b && (
        <Sheet title={m.label} onClose={() => setMatch(null)}>
          <button className="btn primary big" onClick={() => start(m.id, [m.a as string, m.b as string], m.label)}>{cardFor(m.id) ? 'Open the scorecard' : 'Score this match'}</button>
          <h3>Or enter the winner</h3>
          <Field label="Reason (optional)" hint="Forfeit, putt-off, scored on paper."><input value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} /></Field>
          <div className="actions">
            {[m.a, m.b].map((s) => <button key={s} className="btn" onClick={() => { live.append([{ t: 'bracket-result', matchId: m.id, winner: s, ...(reason.trim() ? { reason: reason.trim() } : {}) }]); setMatch(null); say(`${name(s)} moves on.`) }}>{name(s)} won</button>)}
            {p.folded.bracketResults.has(m.id) && <button className="btn quiet" onClick={() => { live.append([{ t: 'bracket-result', matchId: m.id, winner: null }]); setMatch(null) }}>Clear entered result</button>}
          </div>
        </Sheet>
      )}
    </section>
  )
}
