import { mergeLogs, versionVector, type EventConfig, type LogEvent, type Projection, type SeasonConfig } from '../engine'
import { isEventConfig } from '../engine'
import { APP_NAME, CLOUD, NS } from '../config/site'
import { db, loadLog, saveEntries, type EventRecord, type RosterPlayer } from '../store/db'
import { forgetOpenEvent, LiveEvent } from '../store/live'
import { getLibrary, loadLibrary, noteEvent, saveFormat, savePlayers, saveSeason } from '../store/library'
import { deriveKeys, fromB64, toB64, viewerCode } from './codes'
import { isLogEvent, isSeason } from './guard'
import { checkEntries, grantedIn } from './signing'

const MAX_INFLATED = 60_000_000

async function pipe(data: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array> {
  const reader = new Blob([data]).stream().pipeThrough(stream).getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) throw new Error('That is too large to open.')
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
export const pack = async (v: unknown) => toB64(await pipe(new TextEncoder().encode(JSON.stringify(v)), new CompressionStream('deflate-raw')))
export const unpack = async (s: string): Promise<unknown> => JSON.parse(new TextDecoder().decode(await pipe(fromB64(s), new DecompressionStream('deflate-raw'), 5_000_000)))

/** Address of a page in this app, whatever path it is hosted under. */
export const appUrl = (hash: string) => `${location.origin}${location.pathname}#${hash}`

// ---- results links: a small, read-only picture of the standings that fits in a QR code
export interface ResultsCard { name: string; date: string; format: string; final: boolean; rows: [place: string, name: string, score: string][]; more: number }

export function resultsCard(p: Projection, limit = 24): ResultsCard {
  const rows = p.standings.map((s): [string, string, string] => [s.withdrawn ? 'WD' : `${s.tied ? 'T' : ''}${s.place}`, s.name, s.display])
  return { name: p.folded.meta.name, date: p.folded.meta.date, format: p.config.name, final: p.folded.finalized, rows: rows.slice(0, limit), more: Math.max(0, rows.length - limit) }
}
export const resultsLink = async (c: ResultsCard) => appUrl(`/r/${await pack(c)}`)
export async function readResults(s: string): Promise<ResultsCard | null> {
  try {
    const c = (await unpack(s)) as ResultsCard
    const t = (x: unknown) => typeof x === 'string'
    if (!t(c.name) || !t(c.date) || !t(c.format) || !Array.isArray(c.rows) || !c.rows.every((r) => Array.isArray(r) && r.length === 3 && r.every(t))) return null
    return { name: c.name, date: c.date, format: c.format, final: !!c.final, rows: c.rows, more: Number(c.more) || 0 }
  } catch {
    return null
  }
}

export const formatLink = async (c: EventConfig) => appUrl(`/format/${await pack(c)}`)
export async function readFormat(s: string): Promise<EventConfig | null> {
  try {
    const c = await unpack(s)
    return isEventConfig(c) ? c : null
  } catch {
    return null
  }
}

// ---- files: complete logs, merged on import
interface Bundle { pub: string; scorerCode?: string; events: LogEvent[] }
interface ExportFile { app: typeof NS; version: 1; events: Bundle[]; roster?: RosterPlayer[]; formats?: EventConfig[]; seasons?: SeasonConfig[] }

export function eventFile(record: EventRecord, events: readonly LogEvent[]): ExportFile {
  return { app: NS, version: 1, events: [{ pub: record.pub, events: [...events] }] }
}

/** Everything, including scorer codes: a private backup, not something to pass around. */
export async function backupFile(): Promise<ExportFile> {
  const lib = getLibrary()
  const events = await Promise.all(lib.events.filter((e) => e.pub).map(async (r): Promise<Bundle> => ({ pub: r.pub, ...(r.scorerCode ? { scorerCode: r.scorerCode } : {}), events: await loadLog(r.id) })))
  return { app: NS, version: 1, events, roster: lib.roster, formats: lib.formats, seasons: lib.seasons }
}

export interface ImportResult { events: number; entries: number; rejected: number; firstId?: string }

export async function importFile(text: string): Promise<ImportResult> {
  if (text.length > MAX_INFLATED) throw new Error('That file is too large to open.')
  let f: Partial<ExportFile>
  try {
    f = JSON.parse(text) as Partial<ExportFile>
  } catch {
    throw new Error(`That isn’t a ${APP_NAME} file.`)
  }
  if (f?.app !== NS || f.version !== 1 || !Array.isArray(f.events)) throw new Error(`That isn’t a ${APP_NAME} file.`)
  const result: ImportResult = { events: 0, entries: 0, rejected: 0 }
  for (const b of f.events) {
    if (typeof b?.pub !== 'string' || !Array.isArray(b.events)) { result.rejected++; continue }
    const pub = fromB64(b.pub)
    const id = viewerCode(pub)
    const shaped = b.events.filter((e) => isLogEvent(e, id))
    // Let the open copy finish writing before merging underneath it.
    if (shaped.length) forgetOpenEvent(id)
    const existing = await (await db()).get('events', id)
    const have = await loadLog(id)
    const ok = await checkEntries(shaped, pub, grantedIn(have))
    const good = shaped.filter((_, i) => ok[i])
    result.rejected += b.events.length - good.length
    if (!good.length) continue
    const known = new Set(have.map((e) => e.id))
    const fresh = good.filter((e) => !known.has(e.id))
    let scorerCode = existing?.scorerCode
    if (!scorerCode && typeof b.scorerCode === 'string' && viewerCode((await deriveKeys(b.scorerCode)).pub) === id) scorerCode = b.scorerCode
    const base: EventRecord = existing ?? { id, pub: b.pub, name: '', date: '', kind: 'casual', format: '', finalized: false, live: CLOUD, updatedAt: Date.now(), writers: [], delivered: {} }
    // The file itself proves another copy exists of what it contains.
    const vv = versionVector(good)
    const delivered = { ...base.delivered }
    for (const w of base.writers) delivered[w] = Math.max(delivered[w] ?? 0, existing ? (vv[w] ?? 0) : 0)
    const record = { ...base, pub: b.pub, delivered, ...(scorerCode ? { scorerCode } : {}) }
    await saveEntries(fresh, record)
    const live = await LiveEvent.open(record)
    const p = live.getSnapshot().projection
    if (p) {
      const { meta, finalized } = p.folded
      const full = { ...record, name: meta.name, date: meta.date, kind: meta.kind, format: p.config.name, finalized, ...(meta.season ? { seasonId: meta.season.id } : {}) }
      await saveEntries([], full)
      noteEvent(full)
      if (meta.season && !getLibrary().seasons.some((s) => s.id === meta.season?.id)) await saveSeason(meta.season)
    }
    result.events++
    result.entries += fresh.length
    result.firstId ??= id
  }
  const str = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 200
  if (Array.isArray(f.roster)) {
    const known = new Set(getLibrary().roster.map((p) => p.id))
    await savePlayers(f.roster.filter((p) => str(p?.id) && str(p.name) && Number.isFinite(p.handicap) && !known.has(p.id)))
  }
  for (const c of Array.isArray(f.formats) ? f.formats : []) if (isEventConfig(c) && !getLibrary().formats.some((x) => x.id === c.id)) await saveFormat(c)
  for (const s of Array.isArray(f.seasons) ? f.seasons : []) if (isSeason(s) && !getLibrary().seasons.some((x) => x.id === s.id)) await saveSeason(s)
  await loadLibrary()
  return result
}

export function csv(p: Projection): string {
  // A leading =, +, - or @ in a name would run as a formula in a spreadsheet.
  const cell = (v: string | number) => {
    const s = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) && Number.isNaN(Number(v)) ? `'${v}` : String(v)
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = new Map([...p.results.values()].flatMap((r) => r.lines.map((l) => [l.sideId, l] as const)))
  const field = p.config.contest.kind === 'total'
  const heads = field ? Array.from({ length: p.config.structure.rounds }, (_, r) => p.config.structure.units.map((u) => ({ r, u }))).flat() : []
  const rows: (string | number)[][] = [['Place', 'Name', 'Score', 'Detail', ...heads.map((h) => (p.config.structure.rounds > 1 ? `${p.config.structure.roundNames?.[h.r]?.trim() || `R${h.r + 1}`} ${h.u.label}` : h.u.label))]]
  for (const s of p.standings)
    rows.push([s.withdrawn ? 'WD' : s.place, s.name, field ? s.score : s.display, s.sub ?? '', ...heads.map((h) => { const c = lines.get(s.sideId)?.cells.find((x) => x.round === h.r && x.unitId === h.u.id); return c?.thrown ? c.points : '' })])
  return rows.map((r) => r.map(cell).join(',')).join('\r\n')
}

export function download(name: string, text: string, type: string): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}

/** Offers the phone's share sheet, or downloads when there isn't one. */
export async function shareFile(name: string, text: string, type: string): Promise<void> {
  const file = new File([text], name, { type })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name })
      return
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
    }
  }
  download(name, text, type)
}
export { mergeLogs }
