import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventBody, LogEvent } from '../src/engine'
import { findPreset } from '../src/presets'
import { deriveKeys, formatCode, newScorerCode, parseCode, viewerCode } from '../src/sync/codes'
import { isLogEvent } from '../src/sync/guard'
import { signEvent, verifyEvent } from '../src/sync/signing'
import type { SyncAdapter, SyncHandlers } from '../src/sync/adapter'
import { backupFile, csv, eventFile, importFile, pack, readFormat, readResults, resultsCard } from '../src/sync/share'
import * as dbm from '../src/store/db'
import { getLibrary, loadLibrary } from '../src/store/library'
import { LiveEvent } from '../src/store/live'
import { player } from './helpers'

const ladder = structuredClone(findPreset('ladder')) as NonNullable<ReturnType<typeof findPreset>>
const meta = { name: 'Tuesday', date: '2026-01-06', kind: 'league' as const }
const setup: EventBody[] = [{ t: 'player', player: player('a') }, { t: 'player', player: player('b') }, { t: 'card', card: { id: 'c1', label: 'Card 1', sideIds: ['a', 'b'], startUnit: 0 } }]

/** An in-memory room. Phones can be unplugged, and links cut in both directions. */
class Net {
  nodes = new Map<string, SyncHandlers>()
  cut = new Set<string>()
  link = (a: string, b: string) => [a, b].sort().join('~')
  adapter(id: string): SyncAdapter {
    return {
      kind: 'test', remote: true,
      connect: async (_r, h) => {
        for (const [other, oh] of this.nodes) if (!this.cut.has(this.link(id, other))) { queueMicrotask(() => { h.onPeer(other); oh.onPeer(id) }) }
        this.nodes.set(id, h)
        h.onState('online')
        return {
          send: (data, to) => {
            const wire = JSON.stringify(data)
            for (const [other, oh] of this.nodes) if (other !== id && (!to || to === other) && !this.cut.has(this.link(id, other))) setTimeout(() => oh.onMessage(id, JSON.parse(wire)), 0)
          },
          close: () => { this.nodes.delete(id); for (const oh of this.nodes.values()) oh.onPeerLeft(id) },
        }
      },
    }
  }
}
const quiet: SyncAdapter = { kind: 'none', remote: false, connect: async () => ({ send: () => undefined, close: () => undefined }) }
const connect = (l: LiveEvent, net: Net, id: string) => l.connect({ tabs: quiet, remote: net.adapter(id) })
const phone = (code: string | undefined, from: LiveEvent) => {
  const r = from.getSnapshot().record
  // A stub record: exactly what joining by code produces.
  const { scorerCode: _drop, ...rest } = r
  const open = vi.spyOn(dbm, 'loadLog').mockResolvedValueOnce([])
  return LiveEvent.open({ ...rest, pub: '', writers: [], delivered: {}, ...(code ? { scorerCode: code } : {}) }).finally(() => open.mockRestore())
}
const putt = (l: LiveEvent, outcome: 'make' | 'miss' = 'make') => {
  const t = l.getSnapshot().projection?.results.get('c1')?.next
  if (!t) throw new Error('no turn')
  l.recordPutt('c1', t, outcome)
}
const score = (l: LiveEvent) => l.getSnapshot().projection?.standings.map((s) => s.score).join()

beforeEach(async () => { await loadLibrary() })

describe('codes', () => {
  it('derives a viewer code and signing key from the scorer code', async () => {
    const code = newScorerCode()
    const keys = await deriveKeys(code)
    expect(viewerCode((await deriveKeys(code)).pub)).toBe(viewerCode(keys.pub))
    expect(viewerCode((await deriveKeys(newScorerCode())).pub)).not.toBe(viewerCode(keys.pub))
  })
  it('forgives how people type', () => {
    const f = formatCode('S', '0123456789AB')
    expect(f).toBe('S-0123-4567-89AB')
    expect(parseCode(' s o123 4567 89ab ')).toEqual({ role: 'S', code: '0123456789AB' })
    expect(parseCode('S-iL23-4567-89AB')).toEqual({ role: 'S', code: '1123456789AB' })
    for (const bad of ['', 'S-123', 'X-0123-4567-89AB', 'S-0123-4567-89AU']) expect(parseCode(bad)).toBeNull()
  })
})

describe('signed entries', () => {
  it('rejects tampering and other keys', async () => {
    const keys = await deriveKeys(newScorerCode())
    const other = await deriveKeys(newScorerCode())
    const e = signEvent({ id: 'w-1', eventId: 'E', writer: 'w', seq: 1, lamport: 1, at: 0, by: 'x', body: { t: 'note', text: 'hi' } }, keys)
    expect(await verifyEvent(e, keys.pub)).toBe(true)
    expect(await verifyEvent(JSON.parse(JSON.stringify(e)) as LogEvent, keys.pub)).toBe(true)
    expect(await verifyEvent({ ...e, body: { t: 'note', text: 'no' } }, keys.pub)).toBe(false)
    expect(await verifyEvent(e, other.pub)).toBe(false)
    expect(await verifyEvent({ ...e, sig: '!!' }, keys.pub)).toBe(false)
  })
  it('drops malformed entries', () => {
    const ok = { id: 'w-1', eventId: 'E', writer: 'w', seq: 1, lamport: 1, at: 0, by: '', sig: 's', body: { t: 'note', text: '' } }
    expect(isLogEvent(ok, 'E')).toBe(true)
    for (const bad of [null, { ...ok, id: 'z' }, { ...ok, eventId: 'F' }, { ...ok, lamport: 1e12 }, { ...ok, body: { t: 'player' } }, { ...ok, body: { t: 'config', config: {}, reason: '' } }, { ...ok, body: { t: '__proto__' } }]) expect(isLogEvent(bad, 'E')).toBe(false)
  })
})

describe('local storage', () => {
  it('survives a reload', async () => {
    const l = await LiveEvent.create(meta, ladder)
    l.append(setup)
    putt(l)
    putt(l)
    await l.settled()
    await loadLibrary()
    const rec = getLibrary().events.find((e) => e.id === l.getSnapshot().record.id)
    expect(rec).toMatchObject({ name: 'Tuesday', format: '5-Station Ladder' })
    const again = await LiveEvent.open(rec as dbm.EventRecord)
    expect(score(again)).toBe(score(l))
    putt(again)
    expect(again.getSnapshot().projection?.standings[0]?.score).toBe(3)
  })
  it('keeps going when a save fails, says so, and catches up', async () => {
    const l = await LiveEvent.create(meta, ladder)
    l.append(setup)
    await l.settled()
    const spy = vi.spyOn(dbm, 'saveEntries').mockRejectedValue(new Error('disk full'))
    putt(l)
    await l.settled()
    expect([score(l), l.getSnapshot().saveError]).toEqual(['1,0', 'disk full'])
    spy.mockRestore()
    l.retrySave()
    await l.settled()
    expect(l.getSnapshot().saveError).toBe('')
    expect((await dbm.loadLog(l.getSnapshot().record.id)).length).toBe(l.events().length)
  })
})

describe('phones in a room', () => {
  const host = async () => {
    const l = await LiveEvent.create(meta, ladder, { live: true })
    l.append(setup)
    await l.settled()
    return l
  }
  it('fills in a phone that joins late and empties the outbox', async () => {
    const net = new Net()
    const a = await host()
    putt(a)
    const offline = a.getSnapshot().pending
    expect(offline).toBe(a.events().length)
    await connect(a, net, 'a')
    const b = await phone(a.getSnapshot().record.scorerCode, a)
    await connect(b, net, 'b')
    await vi.waitFor(() => expect(score(b)).toBe(score(a)))
    await vi.waitFor(() => expect(a.getSnapshot().pending).toBe(0))
    putt(b)
    await vi.waitFor(() => expect(score(a)).toBe('2,0'))
    a.disconnect(); b.disconnect()
  })
  it('merges after both scored apart, and flags the disagreement', async () => {
    const net = new Net()
    const a = await host()
    const b = await phone(a.getSnapshot().record.scorerCode, a)
    await connect(a, net, 'a'); await connect(b, net, 'b')
    await vi.waitFor(() => expect(b.events().length).toBe(a.events().length))
    a.disconnect(); b.disconnect()
    putt(a, 'make'); putt(b, 'miss'); putt(a, 'make')
    await connect(b, net, 'b'); await connect(a, net, 'a')
    await vi.waitFor(() => { expect(b.events().length).toBe(a.events().length); expect(a.getSnapshot().pending + b.getSnapshot().pending).toBe(0) })
    expect(score(a)).toBe(score(b))
    expect(a.getSnapshot().projection?.folded.conflicts).toHaveLength(1)
    a.disconnect(); b.disconnect()
  })
  it('passes scores along when two phones cannot reach each other', async () => {
    const net = new Net()
    net.cut.add('a~c')
    const a = await host()
    const code = a.getSnapshot().record.scorerCode
    const viewer = await phone(undefined, a)
    const c = await phone(code, a)
    await connect(a, net, 'a'); await connect(viewer, net, 'v'); await connect(c, net, 'c')
    await vi.waitFor(() => expect(c.events().length).toBe(a.events().length))
    putt(c)
    await vi.waitFor(() => expect(score(a)).toBe('1,0'))
    ;[a, viewer, c].forEach((x) => x.disconnect())
  })
  it('keeps viewers from scoring', async () => {
    const net = new Net()
    const a = await host()
    const v = await phone(undefined, a)
    await connect(a, net, 'a'); await connect(v, net, 'v')
    await vi.waitFor(() => expect(v.events().length).toBe(a.events().length))
    expect(v.getSnapshot().canScore).toBe(false)
    expect(() => putt(v)).toThrow(/only watch/)
    // A hostile peer signs with its own key.
    const forged = signEvent({ id: 'zz-1', eventId: a.getSnapshot().record.id, writer: 'zz', seq: 1, lamport: 99, at: 0, by: 'evil', body: { t: 'finalized' } }, await deriveKeys(newScorerCode()))
    expect(await a.receive([forged])).toEqual([])
    expect(a.getSnapshot().projection?.folded.finalized).toBe(false)
    expect(await v.useScorerCode(newScorerCode())).toBe(false)
    expect(await v.useScorerCode(a.getSnapshot().record.scorerCode ?? '')).toBe(true)
    putt(v)
    await vi.waitFor(() => expect(score(a)).toBe('1,0'))
    a.disconnect(); v.disconnect()
  })
  it('does not confirm entries it failed to save', async () => {
    const net = new Net()
    const a = await host()
    const b = await phone(undefined, a)
    const real = dbm.saveEntries
    const spy = vi.spyOn(dbm, 'saveEntries').mockImplementation(async (e, r) => { if (!r.scorerCode) throw new Error('full'); return real(e, r) })
    await connect(a, net, 'a'); await connect(b, net, 'b')
    await vi.waitFor(() => expect(b.events().length).toBe(a.events().length))
    await new Promise((r) => setTimeout(r, 30))
    expect(a.getSnapshot().pending).toBe(a.events().length)
    spy.mockRestore()
    a.disconnect(); b.disconnect()
  })
})

describe('files and links', () => {
  it('merges an imported file without duplicates and rejects edited entries', async () => {
    const l = await LiveEvent.create(meta, ladder)
    l.append(setup)
    putt(l)
    await l.settled()
    const file = eventFile(l.getSnapshot().record, l.events())
    expect(JSON.stringify(file)).not.toContain(l.getSnapshot().record.scorerCode)
    expect(await importFile(JSON.stringify(file))).toMatchObject({ events: 1, entries: 0, rejected: 0 })
    const bad = structuredClone(file)
    const last = bad.events[0]?.events.at(-1)
    if (last?.body.t === 'attempt') last.body.outcome = 'miss'
    expect(await importFile(JSON.stringify(bad))).toMatchObject({ rejected: 1 })
    await expect(importFile('{"x":1}')).rejects.toThrow(/isn’t a/)
    await expect(importFile('nope')).rejects.toThrow(/isn’t a/)
  })
  it('restores a full backup, scorer rights included', async () => {
    const l = await LiveEvent.create(meta, ladder)
    l.append(setup)
    await l.settled()
    const id = l.getSnapshot().record.id
    const text = JSON.stringify(await backupFile())
    await dbm.deleteEvent(id)
    await importFile(text)
    expect(getLibrary().events.find((e) => e.id === id)?.scorerCode).toBe(l.getSnapshot().record.scorerCode)
  })
  it('round-trips results and formats, and survives junk', async () => {
    const l = await LiveEvent.create(meta, ladder)
    l.append(setup)
    const p = l.getSnapshot().projection
    if (!p) throw new Error()
    expect(await readResults(await pack(resultsCard(p)))).toMatchObject({ name: 'Tuesday', rows: [['T1', 'a', '0'], ['T1', 'b', '0']] })
    expect(await readFormat(await pack(ladder))).toEqual(ladder)
    for (const junk of ['', '???', await pack({ a: 1 })]) expect([await readResults(junk), await readFormat(junk)]).toEqual([null, null])
  })
  it('writes CSV safely', async () => {
    const l = await LiveEvent.create(meta, ladder)
    l.append([{ t: 'player', player: { ...player('x'), name: '=HYPERLINK("http://x")' } }, { t: 'card', card: { id: 'c1', label: '', sideIds: ['x'], startUnit: 0 } }])
    const p = l.getSnapshot().projection
    expect(p && csv(p)).toContain(`"'=HYPERLINK(""http://x"")"`)
  })
})
