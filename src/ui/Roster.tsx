import { useState } from 'react'
import type { RosterPlayer } from '../store/db'
import { removePlayer, savePlayers, useLibrary } from '../store/library'
import { attempt, Field, Icon, NumberField, Sheet } from './components'

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
/** Someone removed still counts, so adding the name again carries on their season. Whoever is on the list now comes first. */
export const findByName = <T extends RosterPlayer>(people: readonly T[], name: string): T | undefined =>
  people.find((p) => !p.archived && same(p.name, name)) ?? people.find((p) => same(p.name, name))

export const remove = (p: RosterPlayer) => attempt(removePlayer(p), `Removed ${p.name}. Past scores stay, and adding the name again brings them back.`)

export function PlayerEditor({ player, onRemove, onClose }: { player: RosterPlayer; onRemove: (p: RosterPlayer) => void; onClose: () => void }) {
  const { roster } = useLibrary()
  const [edit, setEdit] = useState(player)
  const name = edit.name.trim()
  const taken = !same(name, player.name) && roster.some((r) => r.id !== player.id && !r.archived && same(r.name, name))
  const save = () => {
    const { division, ...rest } = edit
    attempt(savePlayers([{ ...rest, name, ...(division?.trim() ? { division: division.trim() } : {}) }]), 'Saved')
    onClose()
  }
  return (
    <Sheet title={player.name} onClose={onClose}>
      <Field label="Name"><input value={edit.name} maxLength={40} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
      {taken && <p className="alert" role="status">{name} is already on your list. Use a different name, or remove one of them.</p>}
      <div className="grid"><NumberField label="Handicap" value={edit.handicap} onChange={(handicap) => setEdit({ ...edit, handicap })} /><Field label="Division"><input value={edit.division ?? ''} maxLength={30} onChange={(e) => setEdit({ ...edit, division: e.target.value })} /></Field></div>
      <p className="hint">Points added in point formats, or strokes taken off in stroke play.</p>
      <button className="btn primary big" disabled={!name || taken || !Number.isFinite(edit.handicap)} onClick={save}>Save</button>
      <button className="btn quiet" onClick={() => { onRemove(player); onClose() }}>Remove from list</button>
    </Sheet>
  )
}

/** Saved players, each one tap from being changed or removed. */
export function EditablePlayers({ players, onRemove = remove }: { players: readonly RosterPlayer[]; onRemove?: (p: RosterPlayer) => void }) {
  const [edit, setEdit] = useState<RosterPlayer | null>(null)
  return (
    <>
      <ul className="list group" aria-label="Saved players">
        {players.map((p) => (
          <li key={p.id} className="player-row">
            <button className="format-row slim" onClick={() => setEdit(p)}><span className="grow"><strong>{p.name}</strong></span><span className="hint">{[p.division, p.handicap ? `hcp ${p.handicap}` : ''].filter(Boolean).join(', ')}</span></button>
            <button className="icon-btn" onClick={() => onRemove(p)} aria-label={`Remove ${p.name}`}><Icon name="close" size={20} /></button>
          </li>
        ))}
      </ul>
      {edit && <PlayerEditor key={edit.id} player={edit} onRemove={onRemove} onClose={() => setEdit(null)} />}
    </>
  )
}
