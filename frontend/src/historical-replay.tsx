import { useState } from 'react'
import { Link } from 'react-router-dom'
import { archiveRange, metrics, value, type HistoricalStatistics, type Prediction, type Reading } from './domain'
import { RiskSummary } from './monitor'
import { ActionForm, Badge, Empty, ErrorBox, Field, Panel, useData } from './ui'

type ApprovedBaseline = { id: string; mode: string; statistics: HistoricalStatistics }
type Replay = {
  timeline: Pick<Reading, 'eventId' | 'measuredAt'>[]
  index: number
  reading: Reading
  result: Prediction['result']
  truncated: boolean
}

const formatTime = (time: string) => new Date(time).toLocaleString()

export function HistoricalReplay({ company, machine }: { company: string; machine: string }) {
  const prefix = '/machines/' + machine
  const baselines = useData<ApprovedBaseline[]>(prefix + '/historical-baselines', company)
  const [selection, setSelection] = useState('')
  const [query, setQuery] = useState('')
  const [event, setEvent] = useState('')
  const approved = baselines.data?.find(item => item.id === selection)
  const replay = useData<Replay>(query ? prefix + '/historical-replay?' + query + '&event=' + encodeURIComponent(event) : '', company)
  const frame = replay.data
  const affected = metrics.filter(metric => {
    const evidence = frame?.result.evidence[metric.field] as { deviation?: number; thresholdExceeded?: boolean } | undefined
    return evidence?.thresholdExceeded || Math.abs(evidence?.deviation ?? 0) >= 3 || frame?.result.faultRisk?.contributors?.includes(metric.field)
  })
  return <Panel title="Historical telemetry replay" subtitle="Archived physical measurements · ESP32 connection optional"
    action={<Link className="button secondary small" to={'/calibration?machine=' + machine}>Manage historical baselines</Link>}>
    <ErrorBox error={baselines.error || replay.error} />
    {baselines.data?.length ? <ActionForm label="Load historical replay" submit={async fields => {
      const range = archiveRange(fields)
      range.set('baseline', selection)
      setEvent('')
      setQuery(range.toString())
      replay.refresh()
    }}>
      <label className="field">Approved baseline<select required value={selection} onChange={change => setSelection(change.target.value)}>
        <option value="">Select a baseline</option>
        {baselines.data.map(item => <option key={item.id} value={item.id}>{item.mode} · {formatTime(item.statistics.learningEnd)}
          {item.statistics.historical.demonstration ? ' · Six-sample demonstration' : ''}</option>)}
      </select></label>
      {approved && <p>Replay must start after {formatTime(approved.statistics.selectionCutoff)}.</p>}
      <Field label="Replay start (local time)" name="from" type="datetime-local" required />
      <Field label="Replay end (local time)" name="to" type="datetime-local" required />
    </ActionForm> : baselines.data && <Empty>Approve a historical baseline on the Baseline learning page to begin replay.</Empty>}
    {replay.loading && <p role="status">Analyzing archived readings…</p>}
    {frame && <div className="callout">
      <Badge>Historical analysis</Badge>
      {baselines.data?.find(item => item.id === new URLSearchParams(query).get('baseline'))?.statistics.historical.demonstration &&
        <Badge>Six-sample demonstration</Badge>}
      <p>Reading {frame.index + 1} of {frame.timeline.length} · {formatTime(frame.reading.measuredAt)}</p>
      <div className="inline-actions">
        <button className="button secondary small" disabled={frame.index === 0} onClick={() => setEvent(frame.timeline[frame.index - 1].eventId)}>Previous reading</button>
        <button className="button secondary small" disabled={frame.index === frame.timeline.length - 1} onClick={() => setEvent(frame.timeline[frame.index + 1].eventId)}>Next reading</button>
        <label className="field">Jump to archived reading<select value={frame.reading.eventId} onChange={change => setEvent(change.target.value)}>
          {frame.timeline.map((item, index) => <option key={item.eventId} value={item.eventId}>{index + 1} · {formatTime(item.measuredAt)}</option>)}
        </select></label>
      </div>
      {frame.truncated && <p>Showing the first 360 readings. Choose a later start to replay more of the archive.</p>}
      <ul>{metrics.map(metric => {
        const sample = value(frame.reading, metric)
        return <li key={metric.id}>{metric.title} · {sample === undefined ? 'Unavailable' : `${sample.toPrecision(4)} ${metric.unit}`}</li>
      })}</ul>
      <p>Anomaly severity <Badge>{frame.result.condition}</Badge></p>
      <p>{frame.result.healthScore == null ? 'Health score unavailable. This reading has no measurements comparable to the baseline.'
        : `Health score ${frame.result.healthScore}/100`}</p>
      {!!affected.length && <p>Affected parameters · {affected.map(metric => metric.title).join(', ')}</p>}
      {!!frame.result.suspected.length && <p>{frame.result.suspected.join(' · ')}</p>}
      <RiskSummary risk={frame.result.faultRisk} />
      {frame.result.faultRisk?.window && <p>The forecast window is relative to the archived reading time.</p>}
      {frame.result.healthScore == null && <p>A forecast requires comparable measurements and sufficient trend evidence.</p>}
    </div>}
  </Panel>
}
