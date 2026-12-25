import { useEffect, useState } from 'react'
import { APP_NAME, CLOUD } from '../config/site'
import { formatCode, parseCode } from '../sync/codes'
import { appUrl, eventFile, resultsCard, resultsLink, shareFile } from '../sync/share'
import { attempt, Choice, copy, QR, say, shareLink, Toggle } from './components'
import type { EventProps } from './Event'

export const fileName = (name: string, ext: string) => `${name.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'event'}.${ext}`

export function Share({ live, snap, p }: EventProps) {
  const { record, sync, pending } = snap
  const [role, setRole] = useState<'V' | 'S'>('V')
  const [code, setCode] = useState('')
  const [results, setResults] = useState('')
  const card = JSON.stringify(resultsCard(p))
  useEffect(() => {
    let stale = false
    resultsLink(JSON.parse(card) as ReturnType<typeof resultsCard>).then((l) => { if (!stale) setResults(l) }, () => undefined)
    return () => { stale = true }
  }, [card])

  const asScorer = role === 'S' && !!record.scorerCode
  const shown = formatCode(asScorer ? 'S' : 'V', asScorer ? (record.scorerCode ?? '') : record.id)
  const link = CLOUD && !asScorer ? `${location.origin}/l/${record.id}` : appUrl(`/join?c=${shown}`)
  const others = sync ? [sync.peers.map((x) => x.name).join(', '), sync.watching ? `${sync.watching} watching` : ''].filter(Boolean).join(', ') : ''
  const cloudState = !sync ? '' : sync.state === 'online' ? `Live.${others ? ` Also here: ${others}.` : ''}${pending ? '' : ' Every score is saved online.'}` : sync.detail || (sync.state === 'error' ? 'Couldn’t connect.' : 'No connection. Keep scoring; everything sends when you’re back.')
  const state = CLOUD ? cloudState : !sync ? '' : sync.peers.length ? `Connected to ${sync.peers.map((x) => x.name).join(', ')}.` : sync.detail || (sync.state === 'error' ? 'Couldn’t connect.' : 'Waiting for other phones to join.')
  return (
    <>
      <section aria-labelledby="h-live">
        <h2 id="h-live">{CLOUD ? 'Live scores' : 'Live on other phones'}</h2>
        <Toggle label={CLOUD ? 'Save online and share live' : 'Connect to other phones'} hint={CLOUD ? 'Anyone with the link can watch, even when this phone is off.' : 'Phones talk directly. A public service introduces them; it never sees the scores.'} checked={record.live} onChange={(v) => attempt(live.setLive(v))} />
        {record.live && (
          <>
            <p role="status">{state}{pending > 0 && ` ${pending} ${pending === 1 ? 'entry is' : 'entries are'} saved here and waiting to be sent.`}{!CLOUD && pending === 0 && !!sync?.peers.length && ' Everything here is on another phone too.'}</p>
            {snap.canScore && <Choice label="Invite someone to" value={role} options={[['V', 'Watch'], ['S', 'Score']]} onChange={setRole} />}
            <div className={`invite ${asScorer ? 'secret' : ''}`}>
              <QR text={link} label={`QR code to ${asScorer ? 'score' : 'watch'} this event`} />
              <p className="code">{shown}</p>
              {snap.canScore && !p.folded.finalized && <p className="hint">Anyone who joins can ask to play. You’ll see their name here and add them.</p>}
              {asScorer && <p className="note">Anyone with this code can change scores. Share it with scorers only.</p>}
              <div className="actions"><button className="btn primary" onClick={() => void shareLink(p.folded.meta.name, link)}>Send link</button><button className="btn" onClick={() => void copy(shown, 'Code')}>Copy code</button></div>
            </div>
            {!CLOUD && <p className="hint">Keep at least one phone with the scores open. Phones that were asleep catch up when they’re both open again.</p>}
          </>
        )}
      </section>
      {!snap.canScore && (
        <section aria-labelledby="h-up">
          <h2 id="h-up">Help score</h2>
          <form className="add-row" onSubmit={(e) => {
            e.preventDefault()
            const c = parseCode(code)
            if (c?.role !== 'S') return say('Scorer codes start with S and have 12 more characters.')
            attempt(live.useScorerCode(c.code).then((ok) => { if (!ok) throw new Error('That code is for a different event.'); say('You can score now.') }))
          }}>
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="S-0000-0000-0000" aria-label="Scorer code" autoCapitalize="characters" autoComplete="off" /><button className="btn">Unlock</button>
          </form>
        </section>
      )}
      <section aria-labelledby="h-res">
        <h2 id="h-res">Send the results</h2>
        <p>A link that shows the standings as they are now. Works any time, with no phone online.</p>
        <div className="actions"><button className="btn" disabled={!results} onClick={() => void shareLink(p.folded.meta.name, results, `${p.folded.meta.name}: ${p.standings.slice(0, 3).map((s) => `${s.place}. ${s.name} ${s.display}`).join(', ')}`)}>Send results link</button></div>
      </section>
      <section aria-labelledby="h-file">
        <h2 id="h-file">No signal?</h2>
        <p>Send the event as a file over AirDrop, Quick Share or text. Opening it in {APP_NAME} merges the scores with no doubles.</p>
        <div className="actions"><button className="btn" onClick={() => attempt(shareFile(fileName(p.folded.meta.name, 'json'), JSON.stringify(eventFile(record, snap.events)), 'application/json'))}>Send event file</button></div>
      </section>
    </>
  )
}
