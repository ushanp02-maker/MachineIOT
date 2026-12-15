import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Activity, AlertCircle, ArrowUpRight, Radio, Settings2 } from 'lucide-react'
import { api } from './api'
import { clock, type RecordRow } from './domain'

export function useData<T>(path: string, company?: string, poll = 0) {
  const key = company + ':' + path
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key: '' })
  const [version, setVersion] = useState(0)
  useEffect(() => {
    if (!path) return
    let active = true
    async function load() {
      try {
        const data = await api<T>(path, company)
        if (active) setState({ key, data })
      } catch (error) {
        if (active) setState({ key, error: (error as Error).message })
      }
    }
    void load()
    const timer = poll ? window.setInterval(load, poll) : undefined
    return () => { active = false; clearInterval(timer) }
  }, [key, path, company, poll, version])
  return { ...(state.key === key ? state : {}), loading: Boolean(path) && (state.key !== key), refresh: () => setVersion(v => v + 1) }
}

export function Brand() {
  return <span className="brand"><span className="brand-icon"><Activity size={20} strokeWidth={2.6} /></span>Machine<span>IOT</span></span>
}

export function Badge({ children }: { children: ReactNode }) {
  const text = String(children)
  const lower = text.toLowerCase()
  let tone = 'neutral'
  if (['healthy', 'normal', 'monitoring', 'baseline ready', 'online', 'completed', 'active', 'approved'].includes(lower)) tone = 'green'
  else if (['critical', 'urgent', 'disabled'].includes(lower)) tone = 'red'
  else if (['warning', 'inspection recommended', 'open', 'collecting', 'review', 'high'].includes(lower)) tone = 'amber'
  else if (['uncalibrated', 'in_progress', 'synthetic'].includes(lower)) tone = 'blue'
  return <span className={'badge ' + tone}><i />{text.replaceAll('_', ' ')}</span>
}

export function ErrorBox({ error }: { error?: string }) {
  return error ? <p className="error" role="alert"><AlertCircle size={17} />{error}</p> : null
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty"><Radio size={25} /><p>{children}</p></div>
}

export function Panel({ title, children, action, subtitle }: { title: string; children: ReactNode; action?: ReactNode; subtitle?: string }) {
  return <section className="panel"><header><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</header>{children}</section>
}

export function Page({ eyebrow, title, description, action, children }: {
  eyebrow?: string; title: string; description?: string; action?: ReactNode; children: ReactNode
}) {
  return <div className="page"><div className="page-header"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}
    <h1>{title}</h1>{description && <p>{description}</p>}</div>{action}</div>{children}</div>
}

export function Field({ label, name, type = 'text', initial, required = false, options }: {
  label: string; name: string; type?: string; initial?: unknown; required?: boolean; options?: Array<[string, string]>
}) {
  return <label className="field">{label}{options
    ? <select name={name} defaultValue={String(initial ?? '')} required={required}>{options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select>
    : type === 'textarea'
      ? <textarea name={name} defaultValue={String(initial ?? '')} required={required} rows={3} />
      : <input name={name} type={type} defaultValue={String(initial ?? '')} required={required} step={type === 'number' ? 'any' : type === 'datetime-local' ? 1 : undefined} />}</label>
}

export function ActionForm({ children, submit, label }: { children: ReactNode; submit: (fields: Record<string, string>) => Promise<void>; label: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try { await submit(Object.fromEntries([...new FormData(event.currentTarget)].map(([k, v]) => [k, String(v)]))) }
    catch (failure) { setError((failure as Error).message) }
    finally { setBusy(false) }
  }
  return <form onSubmit={handle} className="action-form"><div className="fields">{children}</div><ErrorBox error={error} />
    <button className="button primary" disabled={busy}>{busy ? 'Saving…' : label}</button></form>
}

export function Action({ children, run, destructive = false }: { children: ReactNode; run: () => Promise<unknown>; destructive?: boolean }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <div className="action"><button className={'button small ' + (destructive ? 'danger' : 'secondary')} disabled={busy} onClick={async () => {
    if (destructive && !window.confirm(String(children) + '?')) return
    setBusy(true)
    setError('')
    try { await run() } catch (failure) { setError((failure as Error).message) }
    finally { setBusy(false) }
  }}>{busy ? 'Working…' : children}</button><ErrorBox error={error} /></div>
}

export function Records({ rows, columns, actions }: { rows: RecordRow[]; columns: Array<[string, string]>; actions?: (row: RecordRow) => ReactNode }) {
  if (!rows.length) return <Empty>No records to display.</Empty>
  return <div className="table-scroll"><table><thead><tr>{columns.map(([key, name]) => <th key={key}>{name}</th>)}{actions && <th>Actions</th>}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={String(row.id || row.uid || index)}>{columns.map(([key]) => {
      const item = row[key]
      return <td key={key}>{item == null ? '—' : typeof item === 'boolean' ? <Badge>{item ? 'Active' : 'Disabled'}</Badge>
        : ['status', 'connection', 'severity', 'priority'].includes(key) ? <Badge>{String(item)}</Badge>
        : key.endsWith('_at') ? clock(String(item)) : String(item)}</td>
    })}{actions && <td>{actions(row)}</td>}</tr>)}</tbody></table></div>
}

export function ExternalAction({ children }: { children: ReactNode }) {
  return <span className="link-action">{children}<ArrowUpRight size={14} /></span>
}

export function ToolIcon() { return <Settings2 size={15} /> }
