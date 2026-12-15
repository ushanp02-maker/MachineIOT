import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Activity, AlertTriangle, ArrowDownToLine, ArrowRight, Cpu, Gauge, Plus, Search, Waves } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { onValue, ref } from 'firebase/database'
import { api, realtime } from './api'
import { ACOUSTIC_PROFILE, clock, machineStatus, metrics, value, type BaselineProfile, type FaultRisk, type Machine, type Membership, type Prediction, type Reading } from './domain'
import { Action, ActionForm, Badge, Empty, ErrorBox, Field, Page, Panel, useData } from './ui'

export function useLive(company: string) {
  const [live, setLive] = useState<Record<string, { latest?: Reading }>>({})
  const [connected, setConnected] = useState(false)
  useEffect(() => {
    let active = true
    let stop: (() => void) | undefined
    async function listen() {
      try {
        await api('/realtime-access', company, 'POST')
        if (!active || stop) return
        stop = onValue(ref(realtime, `companies/${company}/devices`), snapshot => {
          if (!active) return
          setLive(snapshot.val() || {})
          setConnected(true)
        }, () => {
          if (!active) return
          setConnected(false)
          stop?.()
          stop = undefined
        })
      } catch {
        if (active) setConnected(false)
      }
    }
    void listen()
    const timer = setInterval(listen, 35_000)
    return () => { active = false; stop?.(); clearInterval(timer) }
  }, [company])
  return { live, connected }
}

export function Chart({ readings, metric, extra, baseline }: { readings: Reading[]; metric: typeof metrics[number]; extra?: Reading[]; baseline?: BaselineProfile }) {
  const points = useMemo(() => {
    const grouped = new Map<number, { time: number; value?: number; compare?: number }>()
    for (const reading of readings) {
      const time = new Date(reading.measuredAt).getTime()
      grouped.set(time, { time, value: value(reading, metric) })
    }
    for (const reading of extra || []) {
      const time = new Date(reading.measuredAt).getTime()
      grouped.set(time, { ...grouped.get(time), time, compare: value(reading, metric) })
    }
    return [...grouped.values()].sort((a,b) => a.time - b.time)
  }, [readings, metric, extra])
  if (!points.some(p => p.value !== undefined || p.compare !== undefined)) return <Empty>No {metric.title.toLowerCase()} readings in this interval.</Empty>
  return <div className="chart"><ResponsiveContainer width="100%" height="100%">
    <AreaChart data={points} margin={{ top: 14, right: 20, left: 0, bottom: 0 }}>
      <defs><linearGradient id={'fill-' + metric.id} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={metric.color} stopOpacity={0.26} /><stop offset="100%" stopColor={metric.color} stopOpacity={0.02} /></linearGradient></defs>
      <CartesianGrid vertical={false} stroke="#e7edf5" strokeDasharray="4 4" />
      <XAxis dataKey="time" type="number" domain={['dataMin','dataMax']} axisLine={false} tickLine={false} minTickGap={35} tick={{ fontSize: 11, fill: '#6c798d' }} tickFormatter={time => new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} />
      <YAxis axisLine={false} tickLine={false} width={46} tick={{ fontSize: 11, fill: '#6c798d' }} domain={['auto','auto']} />
      <Tooltip labelFormatter={time => new Date(time).toLocaleString()} formatter={(reading: number) => [reading.toFixed(3), metric.unit]} />
      {baseline && <ReferenceArea y1={baseline.lower ?? baseline.p05} y2={baseline.upper} fill="#16a34a" fillOpacity={0.14} ifOverflow="extendDomain" />}
      {baseline && <ReferenceLine y={baseline.median} stroke="#15803d" strokeDasharray="5 4" ifOverflow="extendDomain" />}
      <Area type="linear" dataKey="value" stroke={metric.color} strokeWidth={2.3} fill={'url(#fill-' + metric.id + ')'} isAnimationActive={false} connectNulls={Boolean(extra)} />
      {extra && <Area type="linear" dataKey="compare" stroke="#e19231" strokeWidth={2} fill="transparent" connectNulls isAnimationActive={false} />}
    </AreaChart>
  </ResponsiveContainer></div>
}

export function useReadings(company: string, machine?: string, from = '', to = '') {
  const query = new URLSearchParams()
  if (from) query.set('from', new Date(from).toISOString())
  if (to) query.set('to', new Date(to).toISOString())
  return useData<Reading[]>(machine ? `/machines/${machine}/readings?` + query : '', company, from || to ? 0 : 5000)
}

function Stat({ title, number, icon, color, note }: { title: string; number: number; icon: React.ReactNode; color: string; note: string }) {
  return <div className="stat"><div className="stat-top"><span className={'stat-icon ' + color}>{icon}</span><span>{title}</span></div>
    <strong>{number}</strong><span className="stat-note">{note}</span></div>
}

export function Overview({ company }: { company: Membership }) {
  const id = company.id
  const machines = useData<Machine[]>('/machines', id, 10000)
  const predictions = useData<Prediction[]>('/predictions', id, 12000)
  const tasks = useData<Array<{ id: string; title: string; machine_name: string; priority: string; status: string }>>('/tasks', id, 15000)
  const totals = useData<{ metrics: { machines: number; devices: number; online: number; open_tasks: number; critical_alerts: number } }>('/overview', id, 15000)
  const { live, connected } = useLive(id)
  const [selected, setSelected] = useState('')
  const [metricIndex, setMetric] = useState(0)
  const fleet = machines.data || []
  const focus = fleet.find(m => m.id === selected) || fleet[0]
  const history = useReadings(id, focus?.id)
  const metric = metrics[metricIndex]
  const liveReading = focus?.device_id ? live[focus.device_id]?.latest : undefined
  const recent = merge(history.data, liveReading?.machineId === focus?.id ? liveReading : undefined)
  const fleetRows = fleet.map(machine => {
    const reading = machine.device_id ? live[machine.device_id]?.latest : undefined
    const forecast = predictions.data?.find(p => p.machine_id === machine.id)
    return { machine, status: machineStatus(machine, reading?.machineId === machine.id ? reading : undefined, forecast) }
  })
  const healthy = fleetRows.filter(row => row.status === 'Healthy').length
  const operating = fleetRows.filter(row => !['Unassigned','Offline','Disabled','Awaiting connection'].includes(row.status)).length
  const stats = totals.data?.metrics
  return <Page eyebrow="OPERATIONS WORKSPACE" title="Fleet overview" description="Monitor machine condition, live signals, and maintenance across your fleet."
    action={company.role === 'ADMIN' && <Link className="button primary" to="/machines/new"><Plus size={17} /> Add machine</Link>}>
    <ErrorBox error={machines.error || totals.error || predictions.error || tasks.error} />
    <div className="stats-grid">
      <Stat title="Total machines" number={stats?.machines ?? fleet.length} icon={<Cpu size={19} />} color="blue" note="Registered assets" />
      <Stat title="Online machines" number={stats?.online ?? operating} icon={<Activity size={19} />} color="green" note={healthy + ' healthy in this view'} />
      <Stat title="Critical alerts" number={stats?.critical_alerts ?? 0} icon={<AlertTriangle size={19} />} color="red" note="Unresolved notifications" />
      <Stat title="Open tasks" number={stats?.open_tasks ?? 0} icon={<Gauge size={19} />} color="amber" note="Scheduled or in progress" />
    </div>
    <div className="overview-middle">
      <Panel title="Live telemetry" subtitle={focus ? focus.name : 'Select a machine to start monitoring'} action={<span className={connected ? 'live-tag' : 'poll-tag'}><i />{connected ? 'Live feed' : 'Archive polling'}</span>}>
        <div className="chart-toolbar"><div className="tabs">{metrics.map((entry, index) => <button key={entry.id} className={metricIndex === index ? 'active' : ''} onClick={() => setMetric(index)}>{entry.title}</button>)}</div>
          {fleet.length > 0 && <select aria-label="Chart machine" value={focus?.id || ''} onChange={event => setSelected(event.target.value)}>{fleet.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}</div>
        {history.error ? <ErrorBox error={history.error} /> : <Chart readings={recent} metric={metric} />}
      </Panel>
      <Panel title="Fleet condition" subtitle="Current monitoring states" action={<Waves size={18} className="muted" />}>
        <div className="fleet-ring" style={{ '--pct': operating ? healthy / operating * 100 + '%' : '0%' } as React.CSSProperties}><div><strong>{healthy}</strong><span>Healthy</span></div></div>
        <div className="legend">{[
          ['Healthy', healthy], ['Needs attention', fleetRows.filter(row => ['Critical','Warning','Inspection recommended'].includes(row.status)).length],
          ['Uncalibrated or insufficient', fleetRows.filter(row => ['Uncalibrated','Insufficient data','Stale data'].includes(row.status)).length],
          ['Disconnected or unassigned', fleetRows.length - operating],
        ].map(([label, count], index) => <div key={label}><i className={'dot color-' + index} /><span>{label}</span><strong>{count}</strong></div>)}</div>
      </Panel>
    </div>
    <div className="overview-middle lower">
      <Panel title="Machines" subtitle="Latest recorded condition" action={<Link to="/machines" className="link-action">View fleet <ArrowRight size={15} /></Link>}>
        {machines.loading ? <Empty>Loading machines…</Empty> : fleetRows.length ?
          <div className="table-scroll"><table><thead><tr><th>Machine</th><th>Location</th><th>Condition</th></tr></thead><tbody>{fleetRows.slice(0, 5).map(({ machine, status }) => <tr key={machine.id}><td><Link className="row-link" to={'/machines/' + machine.id}>{machine.name}</Link><small>{machine.type}{machine.synthetic ? ' · Synthetic' : ''}</small></td><td>{String(machine.details.location || '—')}</td><td><Badge>{status}</Badge></td></tr>)}</tbody></table></div> :
          <Empty>Register a machine and pair a monitoring device to see its condition.</Empty>}
      </Panel>
      <Panel title="Maintenance queue" action={<Link to="/maintenance" className="link-action"><ArrowRight size={16} /></Link>}>
        {tasks.data?.some(t => t.status !== 'COMPLETED') ? <ul className="plain-list">{tasks.data.filter(t => t.status !== 'COMPLETED').slice(0, 4).map(t => <li key={t.id}><div><strong>{t.title}</strong><small>{t.machine_name}</small></div><Badge>{t.priority}</Badge></li>)}</ul> : <Empty>No open maintenance tasks.</Empty>}
      </Panel>
    </div>
    <PredictionList predictions={predictions.data?.slice(0, 3) || []} />
  </Page>
}

const types = ['Electric motor', 'Water pump', 'Industrial fan', 'Compressor', 'Conveyor', 'Gearbox', 'Other']

export function Machines({ company }: { company: Membership }) {
  const [search, setSearch] = useState('')
  const [type, setType] = useState('')
  const [sort, setSort] = useState('name')
  const [page, setPage] = useState(0)
  const data = useData<Machine[]>('/machines?' + new URLSearchParams({ search, type, sort, page: String(page) }), company.id, 10000)
  const predictions = useData<Prediction[]>('/predictions', company.id, 15000)
  return <Page title="Machines" description="Manage monitored assets and inspect their latest condition."
    action={company.role === 'ADMIN' && <Link className="button primary" to="/machines/new"><Plus size={17} /> Add machine</Link>}>
    <Panel title="Machine registry"><div className="filters"><label className="search"><Search size={17} /><input aria-label="Search machines" value={search} placeholder="Search by machine name" onChange={event => { setSearch(event.target.value); setPage(0) }} /></label>
      <select aria-label="Machine type" value={type} onChange={event => { setType(event.target.value); setPage(0) }}><option value="">All machine types</option>{types.map(t => <option key={t}>{t}</option>)}</select>
      <select aria-label="Sort machines" value={sort} onChange={event => { setSort(event.target.value); setPage(0) }}><option value="name">Sort by name</option><option value="recent">Newest first</option></select></div>
      <ErrorBox error={data.error} />
      {data.data?.length ? <div className="table-scroll"><table><thead><tr><th>Machine</th><th>Type</th><th>Location</th><th>Condition</th><th>Last communication</th></tr></thead><tbody>{data.data.map(m => <tr key={m.id}>
        <td><Link className="row-link" to={'/machines/' + m.id}>{m.name}</Link>{m.synthetic && <small>Synthetic</small>}</td><td>{m.type}</td><td>{String(m.details.location || '—')}</td>
        <td><Badge>{machineStatus(m, undefined, predictions.data?.find(p => p.machine_id === m.id))}</Badge></td><td>{m.last_seen ? clock(m.last_seen) : '—'}</td></tr>)}</tbody></table></div> :
        <Empty>{data.loading ? 'Loading machines…' : 'No machines match these filters.'}</Empty>}
      <div className="pagination"><button className="button secondary small" disabled={!page} onClick={() => setPage(p => p - 1)}>Previous</button><span>Page {page + 1}</span><button className="button secondary small" disabled={(data.data?.length ?? 0) < 25} onClick={() => setPage(p => p + 1)}>Next</button></div>
    </Panel>
  </Page>
}

export function MachineForm({ company, save }: { company: Membership; save: (machine: string) => void }) {
  const { machine } = useParams()
  const target = useData<Machine>(machine ? '/machines/' + machine : '', company.id)
  if (company.role !== 'ADMIN') return <Empty>Company administrator access is required.</Empty>
  if (target.loading) return <Empty>Loading machine…</Empty>
  if (target.error) return <ErrorBox error={target.error} />
  const existing = target.data
  const thresholds = existing?.details.thresholds as Record<string, number> | undefined
  return <Page title={machine ? 'Edit machine' : 'Add machine'} description="Enter asset details and optional machine-specific thresholds.">
    <Panel title="Asset information"><ActionForm label="Save machine" submit={async fields => {
      const limits = Object.fromEntries(metrics.filter(metric => fields[metric.field] !== '').map(metric => [metric.field, Number(fields[metric.field])]))
      const payload = { ...fields, thresholds: limits }
      const result = await api<{ id: string }>(machine ? '/machines/' + machine : '/machines', company.id, machine ? 'PATCH' : 'POST', payload)
      save(machine || result.id)
    }}>
      <Field label="Machine name" name="name" initial={existing?.name} required /><Field label="Machine type" name="type" initial={existing?.type} required options={types.map(t => [t,t])} />
      {([['manufacturer','Manufacturer'],['model','Model number'],['serial','Serial number'],['location','Location'],['operatingStatus','Operating status'],['baselineMode','Active calibration mode (optional)'],['installationDate','Installation date'],['description','Description']] as const).map(([key, label]) =>
        <Field key={key} label={label} name={key} initial={existing?.details[key]} type={key === 'installationDate' ? 'date' : key === 'description' ? 'textarea' : 'text'} />)}
      {metrics.map(metric => <Field key={metric.id} label={metric.title + ' threshold (' + metric.unit + ')'} name={metric.field} type="number" initial={thresholds?.[metric.field]} />)}
    </ActionForm></Panel>
  </Page>
}

export function merge(history?: Reading[], live?: Reading) {
  const readings = history || []
  if (!live || readings.some(r => r.eventId === live.eventId)) return readings
  return [...readings, live].sort((a,b) => a.measuredAt.localeCompare(b.measuredAt))
}

export function MachineDetail({ company, archive }: { company: Membership; archive: () => void }) {
  const { machine, sensor } = useParams()
  const data = useData<Machine>('/machines/' + machine, company.id, 10000)
  const predictions = useData<Prediction[]>('/predictions?machine=' + machine, company.id, 12000)
  const all = useData<Machine[]>('/machines', company.id)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [compare, setCompare] = useState('')
  const history = useReadings(company.id, machine, from, to)
  const comparison = useReadings(company.id, compare || undefined, from, to)
  const { live, connected } = useLive(company.id)
  const asset = data.data
  if (!asset) return data.error ? <ErrorBox error={data.error} /> : <Empty>Loading machine…</Empty>
  const latest = asset.device_id ? live[asset.device_id]?.latest : undefined
  const charted = merge(history.data, !from && !to && latest?.machineId === asset.id ? latest : undefined)
  const sample = charted[charted.length - 1]
  const prediction = predictions.data?.[0]
  const status = machineStatus(asset, from || to ? undefined : sample, prediction)
  const applicable = !['Offline','Disabled','Unassigned','Awaiting connection','Stale data','Insufficient data','Uncalibrated'].includes(status)
  const selected = metrics.find(m => m.id === sensor)
  return <Page eyebrow="MACHINE MONITORING" title={asset.name} description={asset.type + ' · ' + String(asset.details.location || 'Location unspecified')}
    action={company.role === 'ADMIN' && <Link className="button secondary" to={'/machines/' + machine + '/edit'}>Edit machine</Link>}>
    <div className="asset-summary"><Badge>{status}</Badge>{asset.synthetic && <Badge>Synthetic</Badge>}<span>{sample ? 'Latest displayed reading ' + clock(sample.measuredAt) : 'No readings'}</span>
      {applicable && prediction?.result.healthScore != null && <strong>Health {prediction.result.healthScore}/100</strong>}</div>
    <div className="sensor-grid">{metrics.map(metric => {
      const measurement = sample ? value(sample, metric) : undefined
      return <Link key={metric.id} className="stat sensor-card" to={'/machines/' + machine + '/signals/' + metric.id}>
        <div className="stat-top"><span>{metric.title}</span><ArrowRight size={16} /></div><strong>{measurement === undefined ? 'Unavailable' : measurement.toFixed(2)}</strong>
        <span className="stat-note">{metric.unit}</span></Link>
    })}</div>
    <Panel title={selected ? selected.title + ' analysis' : 'Signal history'} subtitle={from || to ? 'Historical range' : connected ? 'Live telemetry and archived history' : 'Archived telemetry updates every five seconds'}
      action={<button className="button secondary small" onClick={() => download('readings.json', charted)}><ArrowDownToLine size={15} /> Export</button>}>
      <div className="filters">
        <label className="field">From<input type="datetime-local" value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label className="field">To<input type="datetime-local" value={to} onChange={e => setTo(e.target.value)} /></label>
        <label className="field">Compare machine<select value={compare} onChange={e => setCompare(e.target.value)}><option value="">None</option>{all.data?.filter(m => m.id !== machine).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      </div>
      <ErrorBox error={history.error || comparison.error} />
      {(selected ? [selected] : metrics).map(metric => <div key={metric.id}><div className="chart-label">{metric.title} <small>{metric.unit}</small></div><Chart readings={charted} metric={metric} extra={comparison.data} /></div>)}
    </Panel>
    <PredictionList predictions={predictions.data?.slice(0, 6) || []} />
    <div className="inline-actions"><Link className="button secondary" to={'/calibration?machine=' + machine}>Calibration sessions</Link>
      {company.role !== 'VIEWER' && <Action run={async () => { await api('/machines/' + machine + '/analyze', company.id, 'POST'); predictions.refresh() }}>Analyze latest readings</Action>}
      {company.role === 'ADMIN' && <Action destructive run={async () => { await api('/machines/' + machine, company.id, 'DELETE'); archive() }}>Archive machine</Action>}</div>
  </Page>
}

export function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 500)
}

export function RiskSummary({ risk }: { risk?: FaultRisk }) {
  return <div className="risk-summary">
    <strong>Experimental fault risk · {risk?.risk || 'Insufficient data'}</strong>
    <p>{risk?.window ? `Potential fault window: ${risk.window.fromMinutes}–${risk.window.toMinutes} minutes` : 'No reliable fault window available.'}</p>
    {!risk?.window && risk?.reason && <p>{risk.reason}</p>}
    {risk?.window && risk.scenarioCoverage !== undefined && <small>{Math.round(risk.scenarioCoverage * 100)}% of model scenarios crossed their cumulative damage budget. This is model coverage.</small>}
    {!!risk?.contributors?.length && <p>Contributing signals: {risk.contributors.map(key => metrics.find(metric => metric.field === key)?.title || key).join(', ')}</p>}
  </div>
}

export function PredictionList({ predictions }: { predictions: Prediction[] }) {
  return <Panel title="Condition and forecast history" subtitle="Experimental degradation estimates">
    {!predictions.length ? <Empty>No predictions have been recorded.</Empty> :
      <div className="prediction-list">{predictions.map(p => <details key={p.id}><summary><span><strong>{p.name}</strong><small>{clock(p.created_at)} · {p.result.dataSource} · {p.result.modelVersion}</small></span><Badge>{p.result.condition}</Badge></summary>
        <div className="prediction-body"><RiskSummary risk={p.result.faultRisk} />
          {p.result.dataSource === 'device' && p.result.acousticProfile !== ACOUSTIC_PROFILE &&
            (p.result.evidence.soundRms as { available?: boolean } | undefined)?.available &&
            <p>Historical assessment used legacy acoustic measurements.</p>}
          {p.result.suspected.length > 0 && <p>{p.result.suspected.join(' · ')}</p>}
          {p.result.actions.map(action => <p key={action}>{action}</p>)}
          {Object.entries(p.result.evidence).map(([key, detail]) => {
            if (detail === true) return <p key={key}>Joint anomaly flagged by Isolation Forest.</p>
            if (typeof detail !== 'object' || detail === null) return null
            const evidence = detail as { available?: boolean; deviation?: number; slope?: number; thresholdExceeded?: boolean; persistence?: number; scorePenalty?: number }
            return <div key={key} className="evidence"><strong>{metrics.find(m => m.field === key)?.title || key}</strong>
              <span>{evidence.available ? evidence.deviation === undefined ? 'Available' : `${evidence.deviation} baseline deviations` : 'Unavailable'}</span>
              {evidence.slope != null && <span>Increasing {evidence.slope.toPrecision(3)} deviations/min</span>}
              {evidence.persistence != null && <span>{Math.round(evidence.persistence * 100)}% of window elevated</span>}
              {evidence.scorePenalty != null && <span>−{evidence.scorePenalty} points</span>}
              {evidence.thresholdExceeded && <Badge>Warning</Badge>}</div>
          })}</div></details>)}</div>}
  </Panel>
}
