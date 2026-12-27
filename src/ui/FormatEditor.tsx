import { useState } from 'react'
import { isBracketable, TIEBREAKER_LABELS, validateConfig, type BonusCondition, type BonusRule, type ContestConfig, type EventConfig, type ScorerConfig, type StationOrHoleDef, type Tiebreaker } from '../engine'
import { randomId } from '../sync/codes'
import { Choice, Field, Header, NumberField, Stepper, Toggle } from './components'
import { describeRules } from './describe'

const CONTESTS: Record<ContestConfig['kind'], { label: string; make: () => ContestConfig }> = {
  total: { label: 'Total score', make: () => ({ kind: 'total' }) },
  race: { label: 'Race to a target', make: () => ({ kind: 'race', target: 21, cancellation: true, winBy: 1, overshoot: 'allow', bustTo: 15, maxInnings: 50 }) },
  match: { label: 'Match play', make: () => ({ kind: 'match', tie: 'sudden-death' }) },
  skins: { label: 'Skins', make: () => ({ kind: 'skins', value: 1, carry: true, leftover: 'putt-off' }) },
  elimination: { label: 'Last one standing', make: () => ({ kind: 'elimination', style: 'caller', letters: 'PUTT', callerKeeps: true }) },
  progression: { label: 'First around the course', make: () => ({ kind: 'progression', puttsPerTurn: 2, continueOnMake: false, onMiss: 'stay', maxTurns: 100 }) },
}
const SCORERS: Record<ScorerConfig['kind'], { label: string; make: () => ScorerConfig }> = {
  points: { label: 'Points per make', make: () => ({ kind: 'points' }) },
  table: { label: 'Points by number made', make: () => ({ kind: 'table', pointsByMakes: [0, 1, 2, 4, 7, 10] }) },
  bowling: { label: 'Bowling frames', make: () => ({ kind: 'bowling', variant: 'rollover', strike: 10, spare: 5, metalPins: 0 }) },
  strokes: { label: 'Putts until it drops', make: () => ({ kind: 'strokes', maxStrokes: 5 }) },
}
const BONUSES: [BonusCondition, string][] = [
  ['all-made', 'All made'], ['first-made', 'First putt made'], ['last-made', 'Last putt made'], ['first-and-last', 'First and last made'], ['makes-at-least', 'At least this many made'], ['every-n-in-a-row', 'Every time this many in a row'], ['none-made', 'None made'],
]

/** Keeps dependent settings consistent when a big choice changes. */
export function settle(c: EventConfig): EventConfig {
  const scorer = c.contest.kind === 'race' && c.scorer.kind === 'strokes' ? SCORERS.points.make() : c.scorer
  const strokes = scorer.kind === 'strokes'
  const canNet = c.contest.kind === 'total' || c.contest.kind === 'race'
  return {
    ...c, scorer,
    outcomes: strokes && c.outcomes.fault === 'zero-unit' ? { ...c.outcomes, fault: 'penalty' } : c.outcomes,
    ranking: {
      ...c.ranking, direction: strokes ? 'low' : 'high', handicap: canNet ? c.ranking.handicap : 'gross',
      tiebreakers: c.ranking.tiebreakers.filter((t) => t !== 'head-to-head' || isBracketable(c.contest)),
    },
  }
}

const numbers = (s: string) => s.split(/[\s,]+/).filter(Boolean).map(Number)

export function FormatEditor({ initial, title, saveLabel, onSave, onClose, note }: { initial: EventConfig; title: string; saveLabel: string; onSave: (c: EventConfig) => void; onClose: string; note?: string }) {
  const [c, setC] = useState(initial)
  const [tableText, setTableText] = useState(initial.scorer.kind === 'table' ? initial.scorer.pointsByMakes.join(', ') : '0, 1, 2, 4, 7, 10')
  const [weightText, setWeightText] = useState(initial.scorer.kind === 'points' ? (initial.scorer.attemptValues?.join(', ') ?? '') : '')
  const up = (patch: Partial<EventConfig>) => setC((x) => settle({ ...x, ...patch }))
  const structure = (patch: Partial<EventConfig['structure']>) => up({ structure: { ...c.structure, ...patch } })
  const setUnit = (i: number, patch: Partial<StationOrHoleDef>) => structure({ units: c.structure.units.map((u, j) => (j === i ? { ...u, ...patch } : u)) })
  const outcomes = (patch: Partial<EventConfig['outcomes']>) => up({ outcomes: { ...c.outcomes, ...patch } })
  const ranking = (patch: Partial<EventConfig['ranking']>) => up({ ranking: { ...c.ranking, ...patch } })
  const contest = <K extends ContestConfig['kind']>(k: Extract<ContestConfig, { kind: K }>, patch: Partial<Extract<ContestConfig, { kind: K }>>) => up({ contest: { ...k, ...patch } as ContestConfig })
  const bonus = (i: number, patch: Partial<BonusRule>) => up({ bonuses: c.bonuses.map((b, j) => (j === i ? { ...b, ...patch } : b)) })

  const noun = c.structure.unitName
  const Noun = noun[0]?.toUpperCase() + noun.slice(1)
  const setCount = (n: number) => {
    const { units } = c.structure
    if (n < units.length) return structure({ units: units.slice(0, n) })
    const last = units[units.length - 1]
    if (last) structure({ units: [...units, { ...last, id: `u${randomId(6)}`, label: `${Noun} ${units.length + 1}` }] })
  }
  const problems = validateConfig(c)
  const k = c.contest
  const s = c.scorer
  const party = k.kind === 'elimination' || k.kind === 'progression'
  const rounds = Array.from({ length: c.structure.rounds }, (_, r) => r)
  const perRound = k.kind === 'total' && c.structure.rounds > 1
  const split = perRound && !!c.structure.roundNames
  const fixedPutts = !party && (s.kind === 'points' || s.kind === 'table')

  return (
    <main className="page editor">
      <Header title={title} parent={onClose} />
      {note && <p className="note">{note}</p>}
      <Field label="Name"><input value={c.name} maxLength={60} onChange={(e) => up({ name: e.target.value })} /></Field>
      <div className="rules-summary" aria-live="polite">{describeRules(c).map((r) => <p key={r}>{r}</p>)}</div>

      <details open>
        <summary>How you win</summary>
        <Field label="Contest">
          <select value={k.kind} onChange={(e) => up({ contest: CONTESTS[e.target.value as ContestConfig['kind']].make() })}>{Object.entries(CONTESTS).map(([v, x]) => <option key={v} value={v}>{x.label}</option>)}</select>
        </Field>
        {k.kind === 'race' && <>
          <NumberField label="Race to" value={k.target} onChange={(target) => contest(k, { target })} />
          <Toggle label="Matching points cancel" checked={k.cancellation} onChange={(cancellation) => contest(k, { cancellation })} />
          <Choice label="Going past the target" value={k.overshoot} options={[['allow', 'Counts as a win'], ['bust', 'Drops you back']]} onChange={(overshoot) => contest(k, { overshoot })} />
          {k.overshoot === 'bust' ? <NumberField label="Drop back to" value={k.bustTo} onChange={(bustTo) => contest(k, { bustTo })} /> : <Stepper label="Win by" value={k.winBy} min={1} max={10} onChange={(winBy) => contest(k, { winBy })} />}
        </>}
        {k.kind === 'match' && <Choice label="Level at the end" value={k.tie} options={[['halve', 'Half each'], ['sudden-death', 'Sudden death']]} onChange={(tie) => contest(k, { tie })} />}
        {k.kind === 'skins' && <>
          <NumberField label="Value of each skin" value={k.value} onChange={(value) => contest(k, { value })} />
          <Toggle label="Ties carry over" checked={k.carry} onChange={(carry) => contest(k, { carry })} />
          <Choice label={`Tied on the last ${noun}`} value={k.leftover} options={[['putt-off', 'Putt-off'], ['split', 'Split it'], ['push', 'Nobody wins it']]} onChange={(leftover) => contest(k, { leftover })} />
        </>}
        {k.kind === 'elimination' && <>
          <Choice label="Style" value={k.style} options={[['caller', 'Match the caller'], ['field', 'Everyone putts']]} onChange={(style) => contest(k, { style })} />
          <Field label="Word" hint="One life per letter."><input value={k.letters} maxLength={12} autoCapitalize="characters" onChange={(e) => contest(k, { letters: e.target.value.toUpperCase().replace(/\s/g, '') })} /></Field>
          {k.style === 'caller' && <Toggle label="Caller keeps calling after a make" checked={k.callerKeeps} onChange={(callerKeeps) => contest(k, { callerKeeps })} />}
        </>}
        {k.kind === 'progression' && <>
          <Stepper label="Putts per turn" value={k.puttsPerTurn} min={1} max={10} onChange={(puttsPerTurn) => contest(k, { puttsPerTurn })} />
          <Toggle label="Keep putting while you make them" checked={k.continueOnMake} onChange={(continueOnMake) => contest(k, { continueOnMake })} />
          <Choice label="Turn with no makes" value={k.onMiss} options={[['stay', 'Stay put'], ['back-one', 'Back one'], ['restart', 'Start over']]} onChange={(onMiss) => contest(k, { onMiss })} />
        </>}
      </details>

      {!(k.kind === 'elimination' && k.style === 'caller') && (
        <details>
          <summary>Layout: {c.structure.units.length} {noun}{c.structure.units.length === 1 ? '' : 's'}</summary>
          <Stepper label={`Number of ${noun}s`} value={c.structure.units.length} min={1} max={36} onChange={setCount} />
          {k.kind !== 'race' && k.kind !== 'elimination' && <Stepper label={k.kind === 'progression' ? 'Laps' : 'Rounds'} value={c.structure.rounds} min={1} max={20} onChange={(rounds) => structure({ rounds })} />}
          {perRound && <Toggle label="Each round has its own distances" hint="For example, short putts first, then long." checked={!!c.structure.roundNames} onChange={(on) => { const { roundNames: _, ...rest } = c.structure; up({ structure: on ? { ...rest, roundNames: rounds.map((r) => ['Short putts', 'Long putts'][r] ?? '') } : { ...rest, units: rest.units.map(({ roundFt: _ft, ...u }) => u) } }) }} />}
          {split && <div className="grid">{rounds.map((r) => <Field key={r} label={`Round ${r + 1} name`}><input value={c.structure.roundNames?.[r] ?? ''} maxLength={40} placeholder={`Round ${r + 1}`} onChange={(e) => structure({ roundNames: rounds.map((i) => (i === r ? e.target.value : (c.structure.roundNames?.[i] ?? ''))) })} /></Field>)}</div>}
          <div className="units">
            {c.structure.units.map((u, i) => (
              <fieldset key={u.id} className="unit-edit">
                <legend>{u.label}</legend>
                <Field label="Name"><input value={u.label} maxLength={30} onChange={(e) => setUnit(i, { label: e.target.value })} /></Field>
                <div className="grid">
                  {split ? rounds.map((r) => <NumberField key={r} label={`Feet, round ${r + 1}`} value={u.roundFt?.[r] ?? NaN} onChange={(n) => setUnit(i, { roundFt: rounds.map((j) => (j === r ? (Number.isNaN(n) ? null : n) : (u.roundFt?.[j] ?? null))) })} />) : <NumberField label="Feet" value={u.distanceFt ?? NaN} onChange={(n) => setUnit(i, Number.isNaN(n) ? { distanceFt: undefined as never } : { distanceFt: n })} />}
                  {!party && s.kind !== 'strokes' && <NumberField label="Multiplier" value={u.multiplier} onChange={(multiplier) => setUnit(i, { multiplier })} />}
                  {fixedPutts && <NumberField label="Putts" step="1" value={u.attempts} onChange={(attempts) => setUnit(i, { attempts })} />}
                  {s.kind === 'strokes' && !party && <NumberField label="Par" step="1" value={u.par ?? NaN} onChange={(n) => setUnit(i, Number.isNaN(n) ? { par: undefined as never } : { par: n })} />}
                </div>
              </fieldset>
            ))}
          </div>
          {!party && <>
            <Choice label="Turn order" value={c.structure.turnOrder} options={[['player', 'Finish, then pass'], ['attempt', 'One putt each']]} onChange={(turnOrder) => structure({ turnOrder })} />
            <Choice label="Who goes first" value={c.structure.leadOff} options={[['rotate', 'Rotate'], ['fixed', 'Same order']]} onChange={(leadOff) => structure({ leadOff })} />
          </>}
        </details>
      )}

      {!party && (
        <details>
          <summary>Scoring: {SCORERS[s.kind].label.toLowerCase()}</summary>
          <Field label="Scoring method"><select value={s.kind} onChange={(e) => up({ scorer: SCORERS[e.target.value as ScorerConfig['kind']].make() })}>{Object.entries(SCORERS).filter(([v]) => !(k.kind === 'race' && v === 'strokes')).map(([v, x]) => <option key={v} value={v}>{x.label}</option>)}</select></Field>
          {s.kind === 'points' && <>
            <div className="grid"><NumberField label="Make" value={c.outcomes.make} onChange={(make) => outcomes({ make })} /><NumberField label="Miss" value={c.outcomes.miss} onChange={(miss) => outcomes({ miss })} /></div>
            <Field label="Weight by putt" hint="Optional. For example 2, 1 makes the first putt count double."><input inputMode="text" value={weightText} onChange={(e) => { setWeightText(e.target.value); const v = numbers(e.target.value); up({ scorer: v.length ? { kind: 'points', attemptValues: v } : { kind: 'points' } }) }} /></Field>
          </>}
          {s.kind === 'table' && <Field label="Points for 0, 1, 2… makes" hint="Separate with commas."><input value={tableText} onChange={(e) => { setTableText(e.target.value); up({ scorer: { kind: 'table', pointsByMakes: numbers(e.target.value) } }) }} /></Field>}
          {s.kind === 'bowling' && <>
            <Choice label="Strikes and spares" value={s.variant} options={[['rollover', 'Roll over'], ['flat', 'Flat points']]} onChange={(variant) => up({ scorer: { ...s, variant } })} />
            {s.variant === 'flat' && <div className="grid"><NumberField label="Strike" value={s.strike} onChange={(strike) => up({ scorer: { ...s, strike } })} /><NumberField label="Spare" value={s.spare} onChange={(spare) => up({ scorer: { ...s, spare } })} /></div>}
          </>}
          {s.kind === 'strokes' && <Stepper label={`Most putts per ${noun}`} value={s.maxStrokes} min={1} max={20} onChange={(maxStrokes) => up({ scorer: { ...s, maxStrokes } })} />}
          {s.kind !== 'strokes' && <>
            <Toggle label="Count metal" hint="Hit chains or cage but didn’t stay." checked={c.outcomes.metalEnabled} onChange={(metalEnabled) => outcomes({ metalEnabled })} />
            {c.outcomes.metalEnabled && (s.kind === 'bowling' ? <Stepper label="Pins for metal" value={s.metalPins} min={0} max={9} onChange={(metalPins) => up({ scorer: { ...s, metalPins } })} /> : <NumberField label="Points for metal" value={c.outcomes.metal} onChange={(metal) => outcomes({ metal })} />)}
          </>}
          <Toggle label={`Cap the score per ${noun}`} checked={c.unitCap !== undefined} onChange={(on) => { const { unitCap: _, ...rest } = c; setC(on ? { ...rest, unitCap: 25 } : rest) }} />
          {c.unitCap !== undefined && <NumberField label="Cap" value={c.unitCap} onChange={(unitCap) => up({ unitCap })} />}
        </details>
      )}

      <details>
        <summary>Foot faults</summary>
        <Field label="A foot fault">
          <select value={c.outcomes.fault} onChange={(e) => outcomes({ fault: e.target.value as EventConfig['outcomes']['fault'] })}>
            <option value="none">Isn’t tracked</option><option value="zero-attempt">Wipes the putt</option>
            {!party && s.kind !== 'strokes' && <option value="zero-unit">Zeroes the whole {noun}</option>}
            {!party && <option value="penalty">{s.kind === 'strokes' ? 'Adds penalty strokes' : 'Costs points'}</option>}
          </select>
        </Field>
        {c.outcomes.fault === 'penalty' && <NumberField label="Penalty" value={c.outcomes.faultPenalty} onChange={(faultPenalty) => outcomes({ faultPenalty })} />}
      </details>

      {!party && s.kind !== 'strokes' && (
        <details>
          <summary>Bonuses{c.bonuses.length ? `: ${c.bonuses.length}` : ''}</summary>
          {c.bonuses.map((b, i) => (
            <fieldset key={b.id} className="unit-edit">
              <legend>{b.label || 'Bonus'}</legend>
              <Field label="Name"><input value={b.label} maxLength={40} onChange={(e) => bonus(i, { label: e.target.value })} /></Field>
              <Field label="When"><select value={b.when} onChange={(e) => bonus(i, { when: e.target.value as BonusCondition, ...(b.n ? {} : { n: 3 }) })}>{BONUSES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>
              <div className="grid">
                {(b.when === 'makes-at-least' || b.when === 'every-n-in-a-row') && <NumberField label="Makes" step="1" value={b.n ?? 3} onChange={(n) => bonus(i, { n })} />}
                <NumberField label={b.op === 'add' ? 'Points' : 'Times'} value={b.value} onChange={(value) => bonus(i, { value })} />
              </div>
              <Choice label="Effect" value={b.op} options={[['add', 'Add points'], ['multiply', 'Multiply']]} onChange={(op) => bonus(i, { op })} />
              {b.op === 'add' && <Toggle label={`Scale by ${noun} multiplier`} checked={!!b.scaled} onChange={(scaled) => bonus(i, { scaled })} />}
              <button className="btn quiet" onClick={() => up({ bonuses: c.bonuses.filter((_, j) => j !== i) })}>Remove bonus</button>
            </fieldset>
          ))}
          <button className="btn" onClick={() => up({ bonuses: [...c.bonuses, { id: randomId(6), label: 'Sweep', when: 'all-made', op: 'add', value: 2, n: 3 }] })}>Add a bonus</button>
        </details>
      )}

      <details>
        <summary>Teams, handicaps and ties</summary>
        <Stepper label="Players per side" value={c.sides.size} min={1} max={6} onChange={(size) => up({ sides: { ...c.sides, size } })} />
        {c.sides.size > 1 && !party && <Choice label="Team score" value={c.sides.combine} options={[['sum', 'Add together'], ['best', 'Best counts']]} onChange={(combine) => up({ sides: { ...c.sides, combine } })} />}
        {(k.kind === 'total' || k.kind === 'race') && <Toggle label="Use handicaps" checked={c.ranking.handicap === 'net'} onChange={(on) => ranking({ handicap: on ? 'net' : 'gross' })} />}
        {c.ranking.handicap === 'net' && <NumberField label="Percent of handicap" value={c.ranking.handicapPercent} onChange={(handicapPercent) => ranking({ handicapPercent })} />}
        {!party && <>
          <p className="field-label">Ties are broken in this order</p>
          <ol className="tiebreakers">{c.ranking.tiebreakers.map((t) => <li key={t}><span className="grow">{TIEBREAKER_LABELS[t]}</span><button className="btn small quiet" onClick={() => ranking({ tiebreakers: c.ranking.tiebreakers.filter((x) => x !== t) })} aria-label={`Remove ${TIEBREAKER_LABELS[t]}`}>Remove</button></li>)}</ol>
          <Field label="Add a tiebreaker" hint="A putt-off can always settle what’s left.">
            <select value="" onChange={(e) => { if (e.target.value) ranking({ tiebreakers: [...c.ranking.tiebreakers, e.target.value as Tiebreaker] }) }}>
              <option value="">Choose…</option>
              {(Object.keys(TIEBREAKER_LABELS) as Tiebreaker[]).filter((t) => !c.ranking.tiebreakers.includes(t) && (t !== 'head-to-head' || isBracketable(k))).map((t) => <option key={t} value={t}>{TIEBREAKER_LABELS[t]}</option>)}
            </select>
          </Field>
        </>}
      </details>

      <div className="dock">
        {problems.length > 0 && <ul className="alert" role="alert">{problems.slice(0, 3).map((p) => <li key={p}>{p}</li>)}</ul>}
        <button className="btn primary big" disabled={problems.length > 0} onClick={() => onSave(c)}>{saveLabel}</button>
      </div>
    </main>
  )
}
