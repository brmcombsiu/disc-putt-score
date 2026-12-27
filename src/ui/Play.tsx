import { useEffect, useState } from 'react'
import { CLOUD } from '../config/site'
import type { Claim } from '../store/db'
import { saveClaim, saveSettings, useLibrary } from '../store/library'
import { randomId } from '../sync/codes'
import { isSame, type Ask } from '../sync/ask'
import { attempt, Field, say, Sheet } from './components'
import type { EventProps } from './Event'
import { claim } from './You'

/** Asks with the player this phone already belongs to, so results keep adding up in one place. */
export function askFor(name: string, claims: Claim[], old?: Ask): Ask {
  const n = name.trim().slice(0, 40)
  return { id: claims.find((c) => c.name.toLowerCase() === n.toLowerCase())?.id ?? old?.id ?? `p${randomId(10)}`, name: n }
}

/** Lets someone who joined tell the scorer they want to play. */
export function AskToPlay({ live, snap, p }: Pick<EventProps, 'live' | 'snap' | 'p'>) {
  const { claims, settings } = useLibrary()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const { ask } = snap.record
  const players = [...p.folded.players.values()]
  const mine = players.filter((x) => claims.some((c) => c.id === x.id))
  const claimed = mine.length > 0
  // Added under the ID this phone made up, or let in by its key, so it can only be them.
  const added = players.find((x) => x.id === snap.me) ?? (ask && players.find((x) => x.id === ask.id))
  const { id, name: addedName } = added ?? {}
  useEffect(() => { if (CLOUD && id && addedName && !claimed) void saveClaim({ id, name: addedName }).catch(() => undefined) }, [id, addedName, claimed])
  if (p.folded.finalized || !snap.record.live || snap.me || (snap.canScore && (!ask || claimed || added))) return null
  if (added || claimed) {
    const who = added ? [added] : mine
    if (ask?.pub && who.some((x) => isSame(ask, x))) return <p className="hint" role="status">You’re in as {ask.name}. The scorer can let this phone score your card.</p>
    return <div className="actions">{who.map((x) => <button key={x.id} className="btn" onClick={() => { live.askToPlay({ id: x.id, name: x.name }); say('Asked the scorer.') }}>{who.length > 1 ? `Score ${x.name}’s card` : 'Score my own card'}</button>)}</div>
  }
  const twin = ask && players.find((x) => isSame(ask, x))
  if (twin && !CLOUD) return null
  const show = () => { setName(ask?.name || settings.scorerName); setOpen(true) }
  return (
    <>
      {twin ? (
        <div className="note" role="status"><p>{twin.name} is on the player list.</p><div className="actions"><button className="btn small" onClick={() => claim(twin.id, twin.name, snap.record.id)}>That’s me</button><button className="btn small quiet" onClick={show}>I’m someone else</button></div></div>
      ) : ask ? (
        <div className="note" role="status"><p>Asked to play as {ask.name}. The scorer adds you from here.</p><button className="btn small quiet" onClick={show}>Change name</button></div>
      ) : <button className="btn" onClick={show}>Ask to play</button>}
      {open && (
        <Sheet title="Ask to play" onClose={() => setOpen(false)}>
          <form onSubmit={(e) => { e.preventDefault(); live.askToPlay(askFor(name, claims, ask)); attempt(saveSettings({ scorerName: name.trim() }), 'Sent to the scorer.'); setOpen(false) }}>
            <Field label="Your name" hint="As it should appear on the scoreboard."><input value={name} maxLength={40} autoComplete="name" onChange={(e) => setName(e.target.value)} /></Field>
            <button className="btn primary big" disabled={!name.trim()}>Ask to play</button>
          </form>
        </Sheet>
      )}
    </>
  )
}
