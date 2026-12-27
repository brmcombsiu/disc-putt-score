import qrcode from 'qrcode-generator'
import { useEffect, useId, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { back } from './router'

const PATHS = {
  back: 'M15 5l-7 7 7 7', close: 'M6 6l12 12M18 6L6 18', undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3', plus: 'M12 5v14M5 12h14',
  next: 'M9 5l7 7-7 7', out: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5',
  cards: 'M4 8h12v12H4zM8 8V4h12v12h-4', board: 'M5 20v-6M12 20V5M19 20V10', share: 'M12 15V4M8 8l4-4 4 4M5 13v7h14v-7', manage: 'M4 8h8M16 8h4M4 16h4M12 16h8M14 6v4M10 14v4',
  history: 'M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18', bell: 'M6 16V11a6 6 0 0112 0v5l2 2H4zM10 21h4',
} as const
export type IconName = keyof typeof PATHS
export const Icon = ({ name, size = 24 }: { name: IconName; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
)

export function Header({ title, sub, parent, right }: { title: string; sub?: ReactNode; parent?: string; right?: ReactNode }) {
  return (
    <header className="header">
      {parent !== undefined && <button className="icon-btn" onClick={() => back(parent)} aria-label="Back"><Icon name="back" /></button>}
      <div className="header-text"><h1 tabIndex={-1}>{title}</h1>{sub && <p>{sub}</p>}</div>
      {right}
    </header>
  )
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])
  return (
    <dialog ref={ref} className="sheet" aria-labelledby={id} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose() }}>
      <div className="sheet-body">
        <div className="sheet-head"><h2 id={id}>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
        {children}
      </div>
    </dialog>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span className="field-label">{label}</span>{children}{hint && <span className="hint">{hint}</span>}</label>
}

export function NumberField({ label, value, onChange, hint, step }: { label: string; value: number; onChange: (n: number) => void; hint?: string; step?: string }) {
  // Uncontrolled text, so "0.", "-" and an empty box can be typed on the way to a number.
  return (
    <Field label={label} {...(hint ? { hint } : {})}>
      <input key={Number.isFinite(value) ? 'ok' : 'nan'} type="number" inputMode="decimal" step={step ?? 'any'} defaultValue={Number.isFinite(value) ? value : ''} onChange={(e) => onChange(e.target.value.trim() === '' ? NaN : Number(e.target.value))} autoFocus={!Number.isFinite(value)} />
    </Field>
  )
}

export function Stepper({ label, value, min, max, onChange, format = String }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void; format?: (n: number) => string }) {
  return (
    <div className="row" role="group" aria-label={label}>
      <span className="grow">{label}</span>
      <div className="stepper">
        <button onClick={() => onChange(value - 1)} disabled={value <= min} aria-label={`Fewer: ${label}`}>−</button>
        <output aria-live="polite">{format(value)}</output>
        <button onClick={() => onChange(value + 1)} disabled={value >= max} aria-label={`More: ${label}`}>+</button>
      </div>
    </div>
  )
}

export function Toggle({ label, hint, checked, onChange }: { label: string; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="row toggle">
      <span className="grow">{label}{hint && <span className="hint">{hint}</span>}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  const name = useId()
  return (
    <fieldset className="choice">
      <legend>{label}</legend>
      <div className="choice-options">
        {options.map(([v, text]) => (
          <label key={v} className={v === value ? 'on' : ''}><input type="radio" name={name} checked={v === value} onChange={() => onChange(v)} />{text}</label>
        ))}
      </div>
    </fieldset>
  )
}

export function QR({ text, label }: { text: string; label: string }) {
  const svg = useMemo(() => {
    try {
      const qr = qrcode(0, text.length > 900 ? 'L' : 'M')
      qr.addData(text)
      qr.make()
      const n = qr.getModuleCount()
      let d = ''
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`
      return { n: n + 8, d }
    } catch {
      return null // More than a QR code can hold.
    }
  }, [text])
  if (!svg) return <p className="note">Too much for a QR code. Send the link instead.</p>
  return <svg className="qr" viewBox={`0 0 ${svg.n} ${svg.n}`} role="img" aria-label={label} shapeRendering="crispEdges"><rect width="100%" height="100%" fill="#fff" /><path d={svg.d} fill="#000" /></svg>
}

// ---- toast
let toast: { text: string; key: number } | null = null
const toastSubs = new Set<() => void>()
let said = 0
let timer: ReturnType<typeof setTimeout> | undefined
export function say(text: string): void {
  toast = { text, key: (toast?.key ?? 0) + 1 }
  said = Date.now()
  toastSubs.forEach((f) => f())
  clearTimeout(timer)
  timer = setTimeout(hush, 4000)
}
const hush = () => { clearTimeout(timer); toast = null; toastSubs.forEach((f) => f()) }
// Old news shouldn't follow someone to the next screen; a message sent along with them should.
addEventListener('hashchange', () => { if (Date.now() - said > 250) hush() })
export function Toaster() {
  const t = useSyncExternalStore((f) => { toastSubs.add(f); return () => toastSubs.delete(f) }, () => toast)
  return <div className="toaster" role="status">{t && <div key={t.key} className="toast">{t.text}</div>}</div>
}

/** Runs something that may fail and tells the person if it does. */
export const attempt = (p: Promise<unknown>, done?: string) => void p.then(() => { if (done) say(done) }, (e: unknown) => say(e instanceof Error ? e.message : String(e)))

export async function copy(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    say(`${what} copied`)
  } catch {
    say('Copying is blocked here. Press and hold the text instead.')
  }
}
export async function shareLink(title: string, url: string, text?: string): Promise<void> {
  if (navigator.share) {
    try {
      await navigator.share({ title, url, ...(text ? { text } : {}) })
      return
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
    }
  }
  await copy(text ? `${text}\n${url}` : url, 'Link')
}
