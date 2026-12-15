import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { HistoricalReplay } from './historical-replay'
import { ACOUSTIC_PROFILE, clock, machineStatus, metrics, usesCurrentAcoustics, value, type BaselineSummary, type Machine, type Membership, type Prediction, type Reading, type RecordRow } from './domain'
import { Action, Badge, Empty, ErrorBox, Page, Panel, Records, useData } from './ui'
import { Chart, download, merge, PredictionList, RiskSummary, useLive } from './monitor'
import { api } from './api'
import { HealthHistoryPanel } from './HealthHistoryPanel'
import { SensorDataQualityPanel } from './SensorDataQualityPanel'
import { FaultFrequencyPanel } from './FaultFrequencyPanel'

export const ranges = [
  { label: 'Live', seconds: 900 }, { label: '15 minutes', seconds: 900 },
  { label: '1 hour', seconds: 3600 }, { label: '24 hours', seconds: 86400 },
  { label: '7 days', seconds: 604800 },
  { label: '14 days', seconds: 1209600 },
]

export function readingPath(machine: string, seconds: number, now: number) {
  if (!machine) return ''
  const query = new URLSearchParams({
    from: new Date(now - seconds * 1000).toISOString(),
    to: new Date(now + 30_000).toISOString(),
    bucketSeconds: String(Math.max(1, Math.ceil(seconds / 240))),
  })
  return `/machines/${machine}/readings?${query}`
}

function useSelectedMachine(company: string) {
  const [selected, select] = useState('')
  const [page, setPage] = useState(0)
  const assets = useData<Machine[]>('/machines?page=' + page, company, 10000)
  const machines = assets.data || []
  const machine = machines.find(asset => asset.id === selected) || machines[0]
  return { machine, machines, select, page, setPage, error: assets.error }
}

function MachinePicker({ selected }: { selected: ReturnType<typeof useSelectedMachine> }) {
  return <div className="inline-actions">
    <label className="field">Machine<select aria-label="Machine" value={selected.machine?.id || ''} onChange={event => selected.select(event.target.value)}>
      {selected.machines.length ? selected.machines.map(machine => <option key={machine.id} value={machine.id}>{machine.name}</option>)
        : <option value="">No machines available</option>}
    </select></label>
    {selected.page > 0 && <button className="button secondary small" onClick={() => selected.setPage(selected.page - 1)}>Previous machines</button>}
    {selected.machines.length === 25 && <button className="button secondary small" onClick={() => selected.setPage(selected.page + 1)}>More machines</button>}
  </div>
}

function Trend({ readings, baseline, selected, range, setSelected, setRange }: {
  readings: Reading[]; baseline?: BaselineSummary; selected: number; range: number
  setSelected: (value: number) => void; setRange: (value: number) => void
}) {
  const metric = metrics[selected]
  const stats = baseline?.statistics
  const hasSyntheticHistory = readings.length > 0 && readings.every(reading => reading.synthetic)
  const profile = metric.id !== 'sound' || hasSyntheticHistory || stats?.acousticProfile === ACOUSTIC_PROFILE
    ? stats?.profiles[metric.field] : undefined
  const hasLegacyAcoustic = metric.id === 'sound' && readings.some(reading => reading.sound && !usesCurrentAcoustics(reading))
  return <Panel title="Parameter trend" subtitle={profile ? 'Green shading shows the learned normal range. The dashed line is the baseline median.' : 'Actual measurements from the selected time range.'}>
    <div className="chart-toolbar">
      <div className="tabs" aria-label="Sensor parameter">{metrics.map((entry, index) =>
        <button key={entry.id} className={selected === index ? 'active' : ''} aria-pressed={selected === index} onClick={() => setSelected(index)}>{entry.title}</button>)}</div>
      <label className="field">Time range<select aria-label="Time range" value={range} onChange={event => setRange(Number(event.target.value))}>
        {ranges.map((entry, index) => <option key={entry.label} value={index}>{entry.label}</option>)}
      </select></label>
    </div>
    <p className="chart-label">{metric.title} · {metric.unit}</p>
    {hasLegacyAcoustic && <p className="callout">Legacy acoustic readings are retained in exports and excluded from this trend.</p>}
    <Chart readings={readings} metric={metric} baseline={profile} />
  </Panel>
}

function useTrend(company: string, machine: string, initialRange = 0, live = false) {
  const [selected, setSelected] = useState(0)
  const [range, setRange] = useState(initialRange)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!live) return
    const timer = setInterval(() => setNow(Date.now()), range === 0 ? 30000 : 60000)
    return () => clearInterval(timer)
  }, [range, live])
  const history = useData<Reading[]>(readingPath(machine, ranges[range].seconds, now), company, range === 0 && live ? 5000 : 0)
  return { selected, setSelected, range, setRange: (index: number) => { setNow(Date.now()); setRange(index) }, history }
}

export function Dashboard({ company }: { company: Membership }) {
  const picker = useSelectedMachine(company.id)
  const [historical, setHistorical] = useState(false)
  return <Page title="Dashboard" action={<MachinePicker selected={picker} />}>
    <ErrorBox error={picker.error} />
    <div className="inline-actions" aria-label="Monitoring mode">
      <button className={'button ' + (historical ? 'secondary' : 'primary')} aria-pressed={!historical} onClick={() => setHistorical(false)}>Live monitoring</button>
      <button className={'button ' + (historical ? 'primary' : 'secondary')} aria-pressed={historical} onClick={() => setHistorical(true)}>Historical replay</button>
    </div>
    {historical
      ? picker.machine ? <HistoricalReplay key={picker.machine.id} company={company.id} machine={picker.machine.id} /> : <Empty>Select a machine to replay its archive.</Empty>
      : <LiveDashboard company={company} machine={picker.machine} />}
  </Page>
}

function LiveDashboard({ company, machine }: { company: Membership; machine?: Machine }) {
  const id = company.id
  const prefix = machine ? '/machines/' + machine.id : ''
  const baseline = useData<BaselineSummary>(prefix ? prefix + '/baseline' : '', id, 10000)
  const predictions = useData<Prediction[]>(machine ? '/predictions?machine=' + machine.id : '', id, 12000)
  const warnings = useData<RecordRow[]>('/notifications', id, 15000)
  const trend = useTrend(id, machine?.id || '', 0, true)
  const { live, connected } = useLive(id)
  const latest = machine?.device_id ? live[machine.device_id]?.latest : undefined
  const source = machine?.synthetic ? 'synthetic' : 'device'
  const prediction = predictions.data?.find(item => item.result.dataSource === source &&
    (source === 'synthetic' || item.result.acousticProfile === ACOUSTIC_PROFILE ||
      (item.result.evidence.soundRms as { available?: boolean } | undefined)?.available !== true))
  const readings = merge(trend.history.data, latest?.machineId === machine?.id ? latest : undefined)
    .filter(reading => reading.synthetic === Boolean(machine?.synthetic))
  const assigned = machine?.assigned_at
  const mounted = assigned ? new Date(/Z$|[+-]\d\d:\d\d$/.test(assigned) ? assigned : assigned + 'Z').getTime() : 0
  const sample = [...readings].reverse().find(item => item.deviceId === machine?.device_id && Date.parse(item.measuredAt) >= mounted)
  const machineState = machine ? machineStatus(machine, sample, prediction) : 'Insufficient data'
  const baselineState = baseline.data?.state || 'Not calibrated'
  const offline = ['Offline', 'Stale data', 'Awaiting connection', 'Unassigned', 'Disabled'].includes(machineState)
  const condition = offline ? machineState : baselineState === 'Learning baseline' ? 'Learning' : machineState
  const lastSeen = machine?.last_seen || sample?.measuredAt
  const showScore = !offline && condition !== 'Insufficient data' && condition !== 'Learning' && condition !== 'Uncalibrated'
  const matchingWarnings = warnings.data?.filter(row => !row.resolved && (row.resource_id === machine?.id || row.resource_id === machine?.device_id)).slice(0, 5)
  return <>
    <ErrorBox error={baseline.error || predictions.error || trend.history.error || warnings.error} />
    {!machine ? <Empty>Register a machine in Machines &amp; Devices to begin monitoring.</Empty> : <>
      <div className="asset-summary">
        <Badge>{condition === 'Uncalibrated' ? 'Insufficient data' : condition}</Badge>
        <Badge>{offline ? machineState : 'Online'}</Badge>
        <span>{lastSeen ? 'Last communication ' + clock(lastSeen) : 'No communication recorded'}</span>
        {machine.synthetic && <Badge>Synthetic</Badge>}
        <span>{connected ? 'Live feed' : 'Archive polling'}</span>
      </div>
      <div className="sensor-grid">{metrics.map(metric => {
        const measured = sample ? value(sample, metric) : undefined
        return <div className="stat sensor-card" key={metric.id} style={{ borderTop: '3px solid ' + metric.color }}>
          <span>{metric.title}</span>
          <strong>{measured === undefined ? 'Unavailable' : measured.toFixed(2)}</strong>
          <small>{metric.unit}</small>
        </div>
      })}</div>
      <Trend {...trend} readings={readings} baseline={baseline.data} />
      {!trend.history.loading && !trend.history.error && (
        <SensorDataQualityPanel
          readings={readings}
          machineId={machine.id}
          synthetic={Boolean(machine.synthetic)}
          rangeLabel={ranges[trend.range].label}
        />
      )}
      <Panel title="Machine baseline and condition" action={<Link className="button secondary small" to={'/calibration?machine=' + machine.id}>Manage baseline</Link>}>
        <div className="callout">
          <p><Badge>{baselineState === 'Baseline ready' && showScore && prediction?.result.healthScore != null ? 'Monitoring' : baselineState}</Badge> {baseline.data?.mode}</p>
          {baseline.data?.completedAt && <small>Approved {clock(baseline.data.completedAt)} · {baseline.data.statistics?.baselineVersion || 'Legacy baseline'}</small>}
          {!!baseline.data?.statistics && <ul>{metrics.map(metric => {
            const profile = baseline.data?.statistics?.profiles[metric.field]
            if (profile && metric.id === 'sound' && !machine.synthetic && baseline.data?.statistics?.acousticProfile !== ACOUSTIC_PROFILE) {
              return <li key={metric.field}>Acoustic baseline is legacy. Collect a new baseline to compare corrected readings.</li>
            }
            return profile && <li key={metric.field}>{metric.title}: median {profile.median.toFixed(2)} {metric.unit} ({profile.count} samples)</li>
          })}</ul>}
          {showScore && prediction?.result.healthScore != null && <p><strong>Health {prediction.result.healthScore}/100</strong> · {prediction.result.scoreExplanation || 'Experimental estimate from recorded deviations.'}</p>}
          {showScore && prediction && <ul>{metrics.map(metric => {
            const evidence = prediction.result.evidence[metric.field] as { deviation?: number; slope?: number; scorePenalty?: number } | undefined
            return evidence?.deviation != null && <li key={metric.field}>
              {metric.title}: {evidence.deviation} baseline deviations{evidence.slope != null ? ', increasing' : ''}
              {evidence.scorePenalty ? ` · −${evidence.scorePenalty} health points` : ''}
            </li>
          })}</ul>}
          <RiskSummary risk={showScore ? prediction?.result.faultRisk : undefined} />
          {showScore && prediction?.result.actions.map(action => <p key={action}>{action}</p>)}
          {company.role !== 'VIEWER' && <Action run={async () => {
            await api(prefix + '/analyze', id, 'POST')
            predictions.refresh()
          }}>Assess latest readings</Action>}
        </div>
      </Panel>
      <Panel title="Recent warnings">
        <Records rows={matchingWarnings || []} columns={[[ 'kind','Warning'],['severity','Severity'],['created_at','Time']]} />
      </Panel>
    </>}
  </>
}

export function History({ company }: { company: Membership }) {
  const picker = useSelectedMachine(company.id)
  const machine = picker.machine
  const trend = useTrend(company.id, machine?.id || '', 3)
  const predictions = useData<Prediction[]>(machine ? '/predictions?machine=' + machine.id : '', company.id)
  const records = useData<RecordRow[]>(machine ? '/records?machine=' + machine.id : '', company.id)
  const faults = useData<RecordRow[]>(machine ? '/machines/' + machine.id + '/fault-events' : '', company.id)
  const readings = trend.history.data || []
  const columns = [[ 'title','Task'],['kind','Work type'],['notes','Notes'],['created_at','Recorded']] as [string, string][]
  return <>
    <div className="chart-toolbar history-controls">
      <MachinePicker selected={picker} />
      <button className="button secondary" disabled={!machine} onClick={() => download('machine-history.json', { machine: machine?.name, readings, predictions: predictions.data, faults: faults.data, maintenance: records.data })}>Export selected history</button>
    </div>
    <ErrorBox error={picker.error || trend.history.error || predictions.error || records.error || faults.error} />
    {machine && <>
      <Trend {...trend} readings={readings} />
      <Panel title="Historical readings" subtitle="Latest displayed measurement in each time bucket">
        <Records rows={readings.slice(-15).reverse().map(reading => ({
          id: reading.eventId, time_at: reading.measuredAt,
          temperature: value(reading, metrics[0]) ?? 'Unavailable',
          vibration: value(reading, metrics[1]) ?? 'Unavailable',
          acoustic: value(reading, metrics[2]) ?? (reading.sound && !usesCurrentAcoustics(reading) ? 'Legacy (export only)' : 'Unavailable'),
          source: reading.synthetic ? 'Synthetic' : 'Physical',
        }))} columns={[[ 'time_at','Measured'],['temperature','Temperature (°C)'],['vibration','Vibration (m/s² RMS)'],['acoustic','Acoustic (relative RMS)'],['source','Source']]} />
      </Panel>
      <Panel title="Detected fault events"><Records rows={faults.data || []} columns={[[ 'condition_name','Condition'],['created_at','Detected']]} /></Panel>
      {!faults.loading && !faults.error && faults.data && (
        <FaultFrequencyPanel
          key={machine.id}
          rows={faults.data}
        />
      )}
      {!predictions.loading && !predictions.error && predictions.data && (
        <HealthHistoryPanel
          predictions={predictions.data}
          machineId={machine.id}
          synthetic={Boolean(machine.synthetic)}
        />
      )}
      <PredictionList predictions={predictions.data || []} />
      <Panel title="Completed maintenance"><Records rows={records.data || []} columns={columns} /></Panel>
    </>}
  </>
}
