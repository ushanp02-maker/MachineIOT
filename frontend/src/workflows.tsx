import { useState } from 'react'
import { UsbProvisioning } from './UsbProvisioning'
import { useSearchParams } from 'react-router-dom'
import { Clipboard, Download } from 'lucide-react'
import { api, emulator } from './api'
import { archiveRange, clock, type HistoricalStatistics, type Machine, type Membership, type Prediction, type Profile, type RecordRow } from './domain'
import { Action, ActionForm, Badge, Empty, ErrorBox, Field, Page, Panel, Records, useData } from './ui'
import { download, PredictionList } from './monitor'

export function Devices({ company }: { company: Membership }) {
  const data = useData<RecordRow[]>('/devices', company.id, 8000)
  const assets = useData<Machine[]>('/machines', company.id)
  const [selected, setSelected] = useState('')
  const [usbDevice, setUsbDevice] = useState('')
  const [pairing, setPairing] = useState<{ id: string; code: string }>()
  const history = useData<RecordRow[]>(selected ? '/devices/' + selected + '/history' : '', company.id)
  const connections = useData<RecordRow[]>(selected ? '/devices/' + selected + '/connections' : '', company.id, 8000)
  const device = data.data?.find(row => row.id === selected)
  return <Page title="IoT devices" description="Register, pair, and assign detachable monitoring devices.">
    {company.role === 'ADMIN' && <Panel title="Register monitoring device">
      <ActionForm label="Create pairing code" submit={async fields => {
        setPairing(await api('/devices', company.id, 'POST', { ...fields, synthetic: fields.source === 'demo' }))
        data.refresh()
      }}><Field label="Device name" name="name" required />
        {emulator && <Field label="Device source" name="source" options={[['physical','Physical device'],['demo','Synthetic demo device']]} />}</ActionForm>
      {pairing && <div className="callout"><strong>One-time pairing code · expires in 15 minutes</strong><p>Device ID <code>{pairing.id}</code></p><p>Pairing code <code>{pairing.code}</code></p>
        <Action run={() => navigator.clipboard.writeText(JSON.stringify(pairing))}>Copy pairing details</Action></div>}
    </Panel>}
    <Panel title="Device registry"><ErrorBox error={data.error} />
      <Records rows={data.data || []} columns={[[ 'name','Device'],['connection','Connection'],['hardware_id','Hardware identifier'],['last_seen','Last communication']]}
        actions={row => <button className="button secondary small" onClick={() => setSelected(String(row.id))}>Manage</button>} />
    </Panel>
    {device && <Panel title={String(device.name)} action={<Badge>{String(device.connection)}</Badge>}>
      <div className="callout"><p>Device ID <code>{selected}</code></p>{device.synthetic === true && <Badge>Synthetic</Badge>}
        {device.status != null && <p>{Object.entries(device.status as RecordRow).map(([key, v]) => key + ' ' + String(v)).join(' · ') || 'No device status fields reported.'}</p>}</div>
      {company.role === 'ADMIN' && <>
        <ActionForm key={selected} label="Save assignment" submit={async fields => {
          await api('/devices/' + selected, company.id, 'PATCH', { machineId: fields.machineId || null })
          data.refresh(); history.refresh()
        }}><Field label="Assigned machine" name="machineId" initial={device.machine_id} options={[['','Unassigned'],...(assets.data || []).map(m => [m.id,m.name] as [string,string])]} /></ActionForm>
        <div className="inline-actions inset">{device.synthetic !== true && device.active === true && <button type="button" className="button secondary" onClick={() => setUsbDevice(usbDevice === selected ? '' : selected)}>{usbDevice === selected ? 'Close USB setup' : 'Configure ESP32 via USB'}</button>}<Action run={async () => { setPairing(await api('/devices/' + selected + '/claim-code', company.id, 'POST')) }}>Issue pairing code</Action>
          <Action destructive={device.active === true} run={async () => { await api('/devices/' + selected, company.id, 'PATCH', { active: !device.active }); data.refresh() }}>{device.active ? 'Disable device' : 'Activate device'}</Action>
          <Action destructive run={async () => { await api('/devices/' + selected, company.id, 'PATCH', { revoke: true }); data.refresh() }}>Revoke credential</Action></div>
      </>}
      <div className="chart-label">Assignment history</div>
      <Records rows={history.data || []} columns={[[ 'name','Machine'],['started_at','Assigned from'],['ended_at','Assigned until']]} />
      <div className="chart-label">Connection history</div>
      <ErrorBox error={connections.error || history.error} />
      <Records rows={connections.data || []} columns={[[ 'state','Connection'],['created_at','Recorded']]} />
    </Panel>}
    {device && usbDevice === selected && company.role === 'ADMIN' && device.synthetic !== true && device.active === true &&
      <UsbProvisioning key={selected} deviceId={selected} hardwareId={typeof device.hardware_id === 'string' ? device.hardware_id : undefined}
        pairingCode={pairing?.id === selected ? pairing.code : undefined}
        issueCode={async () => setPairing(await api('/devices/' + selected + '/claim-code', company.id, 'POST'))}
        consumeCode={() => setPairing(current => current?.id === selected ? undefined : current)}
        saved={data.refresh} />}
  </Page>
}

export function Calibration({ company }: { company: Membership }) {
  const assets = useData<Machine[]>('/machines', company.id)
  const [params, setParams] = useSearchParams()
  const machine = params.get('machine') || ''
  const sessions = useData<RecordRow[]>(machine ? '/machines/' + machine + '/calibrations' : '', company.id, 15000)
  return <Page title="Baseline learning" description="Collect normal measurements, review the machine’s baseline, and approve it before monitoring.">
    <Panel title="Calibration sessions">
      <div className="filters"><label className="field">Machine<select value={machine} onChange={event => setParams(event.target.value ? { machine: event.target.value } : {})}><option value="">Select a machine</option>{assets.data?.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label></div>
      <ErrorBox error={sessions.error || assets.error} />
      {machine && company.role === 'ADMIN' && <ActionForm label="Start collecting" submit={async fields => {
        await api('/machines/' + machine + '/calibrations', company.id, 'POST', fields)
        sessions.refresh()
      }}><Field label="Operating mode" name="mode" initial="Normal operating load" required /></ActionForm>}
      {machine && company.role === 'ADMIN' && <details key={machine} className="callout">
        <summary>Learn from historical physical measurements</summary>
        <p>Choose a period known to contain normal operation. Review the selected window and sensor coverage before approving it for historical replay.</p>
        <ActionForm label="Find historical baseline" submit={async fields => {
          await api('/machines/' + machine + '/calibrations/historical?' + archiveRange(fields), company.id, 'POST', {
            mode: fields.mode, allowDemo: fields.sampleRequirement === 'demo',
          })
          sessions.refresh()
        }}>
          <Field label="Operating mode" name="mode" initial="Normal operating load" required />
          <Field label="Search start (local time)" name="from" type="datetime-local" required />
          <Field label="Search end (local time)" name="to" type="datetime-local" required />
          <Field label="Sample requirement" name="sampleRequirement" options={[
            ['standard', 'Standard (at least 12 samples)'], ['demo', 'Allow six-sample demonstration fallback'],
          ]} />
        </ActionForm>
      </details>}
      {sessions.data?.length ? <div className="prediction-list">{sessions.data.map(row => <details key={String(row.id)}><summary><span><strong>{String(row.mode)}</strong><small>{String(row.started_at)}{(row.statistics as HistoricalStatistics | undefined)?.historical && ' · Historical'}</small></span><Badge>{row.status === 'COLLECTING' ? 'Learning baseline' : row.status === 'APPROVED' ? 'Baseline ready' : String(row.status)}</Badge></summary>
        <div className="prediction-body">
          {row.progress != null && <div className="learning-progress">
            {Object.entries(row.progress as Record<string, { count: number; seconds: number }>).map(([metric, progress]) => {
              const minimum = Number(row.minimumSamples)
              const duration = Number(row.minimumSeconds)
              const percent = Math.min(100, 100 * Math.min(progress.count / minimum, duration ? progress.seconds / duration : 1))
              return <label key={metric}>{({ temperatureC: 'Temperature', vibrationRms: 'Vibration', soundRms: 'Acoustic' } as Record<string, string>)[metric]}
                <progress value={percent} max={100} />
                <small>{progress.count}/{minimum} samples · {progress.seconds}/{duration}s</small>
              </label>
            })}
          </div>}
          <HistoricalReview statistics={row.statistics as HistoricalStatistics | undefined} />
          {row.statistics != null && <Records rows={Object.entries((row.statistics as { profiles: Record<string, RecordRow> }).profiles).map(([metric, profile]) => ({ metric, ...profile }))} columns={[[ 'metric','Metric'],['count','Samples'],['mean','Mean'],['std','Standard deviation'],['median','Median'],['p05','P05'],['p95','P95'],['upper','Upper bound']]} />}
          {company.role === 'ADMIN' && ['COLLECTING','REVIEW'].includes(String(row.status)) && <div className="inline-actions">
            <Action run={async () => {
              await api('/calibrations/' + row.id + '/' + (row.status === 'COLLECTING' ? 'calculate' : 'approve'), company.id, 'POST')
              sessions.refresh()
            }}>{row.status === 'COLLECTING' ? 'Calculate baseline' : 'Approve baseline'}</Action>
            <Action destructive run={async () => { await api('/calibrations/' + row.id + '/cancel', company.id, 'POST'); sessions.refresh() }}>Cancel calibration</Action></div>}
        </div></details>)}</div> : <Empty>{machine ? 'No calibration sessions for this machine.' : 'Select a machine to view its baseline history.'}</Empty>}
    </Panel>
  </Page>
}

function HistoricalReview({ statistics }: { statistics?: HistoricalStatistics }) {
  if (!statistics?.historical) return null
  const { historical, learningStart, learningEnd, selectionCutoff } = statistics
  return <div className="callout">
    <Badge>{historical.demonstration ? 'Six-sample demonstration baseline' : 'Historical baseline'}</Badge>
    <p>{clock(learningStart)} to {clock(learningEnd)} · {historical.retainedSamples} retained readings · {historical.excludedOutliers} outliers excluded</p>
    <p>Replay starts after the search cutoff of {clock(selectionCutoff)}. The review table shows the sensors that qualified for this baseline.</p>
  </div>
}

export function Predictions({ company }: { company: Membership }) {
  const data = useData<Prediction[]>('/predictions', company.id, 15000)
  return <Page title="AI predictions" description="Review suspected abnormalities, contributing signals, and experimental forecast ranges.">
    <ErrorBox error={data.error} /><PredictionList predictions={data.data || []} />
  </Page>
}

export function Maintenance({ company, profile, section }: { company: Membership; profile: Profile; section: 'tasks' | 'calendar' | 'records' }) {
  const tasks = useData<RecordRow[]>(section === 'records' ? '/records' : '/tasks', company.id, 12000)
  const assets = useData<Machine[]>(section === 'tasks' ? '/machines' : '', company.id)
  const employees = useData<RecordRow[]>(section === 'tasks' && company.role === 'ADMIN' ? '/employees' : '', company.id)
  const predictions = useData<Prediction[]>(section === 'tasks' && company.role === 'ADMIN' ? '/predictions' : '', company.id)
  const [suggestion, setSuggestion] = useState('')
  const [selected, setSelected] = useState<RecordRow>()
  const admin = company.role === 'ADMIN'
  const items = tasks.data || []
  const proposed = predictions.data?.filter(p => p.result.actions.length).filter((p, i, list) => list.findIndex(other => other.machine_id === p.machine_id) === i) || []
  const picked = proposed.find(p => p.id === suggestion)
  return <Page title={section === 'calendar' ? 'Maintenance calendar' : section === 'records' ? 'Maintenance records' : 'Maintenance tasks'}
    description={section === 'calendar' ? 'Upcoming and completed work grouped by scheduled date.' : 'Track inspections, repairs, and servicing for company assets.'}>
    <ErrorBox error={tasks.error} />
    {section === 'tasks' && admin && <Panel title="Create maintenance task">
      {proposed.length > 0 && <div className="filters"><label className="field">Suggested from prediction<select value={suggestion} onChange={event => setSuggestion(event.target.value)}>
        <option value="">Create manually</option>{proposed.map(p => <option key={p.id} value={p.id}>{p.name} · {p.result.actions[0]}</option>)}</select></label></div>}
      <ActionForm key={suggestion} label="Create task" submit={async fields => { await api('/tasks', company.id, 'POST', fields); tasks.refresh() }}>
        <Field label="Task title" name="title" initial={picked?.result.actions[0]} required />
        <Field label="Machine" name="machineId" initial={picked?.machine_id} options={[[ '', 'Select a machine'],...(assets.data || []).map(m => [m.id,m.name] as [string,string])]} required />
        <Field label="Priority" name="priority" initial="NORMAL" options={['LOW','NORMAL','HIGH','URGENT'].map(p => [p,p])} />
        <Field label="Due date" name="dueDate" type="date" />
        <Field label="Technician" name="assignee" options={[[ '', 'Unassigned'],...(employees.data || []).filter(e => e.active && e.role !== 'VIEWER').map(e => [String(e.uid),String(e.email)] as [string,string])]} />
      </ActionForm>
    </Panel>}
    {section === 'calendar' ? <Panel title="Scheduled work">
      {items.some(row => row.due_date) ? [...new Set(items.filter(row => row.due_date).map(row => String(row.due_date)))].sort().map(day =>
        <div className="calendar-day" key={day}><h3>{day}</h3><Records rows={items.filter(row => row.due_date === day)} columns={[[ 'title','Task'],['machine_name','Machine'],['status','Status'],['technician','Technician']]} /></div>) : <Empty>No scheduled work.</Empty>}
    </Panel> : <Panel title={section === 'records' ? 'Completed work and inspection notes' : 'Task list'}>
      <Records rows={items} columns={section === 'records' ? [[ 'machine_name','Machine'],['title','Task'],['kind','Work type'],['notes','Notes'],['created_at','Recorded']] :
        [[ 'title','Task'],['machine_name','Machine'],['priority','Priority'],['due_date','Due date'],['status','Status'],['technician','Technician']]}
        actions={section === 'tasks' && company.role !== 'VIEWER' ? row => row.status !== 'COMPLETED' && (admin || row.assignee === profile.uid) && <button className="button secondary small" onClick={() => setSelected(row)}>Update</button> : undefined} />
    </Panel>}
    {selected && <Panel title={'Update ' + selected.title}><ActionForm key={String(selected.id)} label="Save task update" submit={async fields => {
      const payload = fields.notes ? fields : { status: fields.status }
      await api('/tasks/' + selected.id, company.id, 'PATCH', payload); setSelected(undefined); tasks.refresh()
    }}><Field label="Status" name="status" initial={selected.status} options={['OPEN','IN_PROGRESS','COMPLETED'].map(s => [s,s.replaceAll('_',' ')])} />
      <Field label="Work type" name="kind" options={['INSPECTION','REPAIR','SERVICE'].map(s => [s,s])} /><Field label="Technician notes" name="notes" type="textarea" /></ActionForm></Panel>}
  </Page>
}

export function Notifications({ company }: { company: Membership }) {
  const data = useData<RecordRow[]>('/notifications', company.id, 10000)
  return <Page title="Notifications" description="Review, acknowledge, and resolve monitoring and maintenance alerts.">
    <Panel title="Alert inbox"><ErrorBox error={data.error} />
      {data.data?.length ? <div className="prediction-list">{data.data.map(row => <details key={String(row.id)}><summary><span><strong>{String(row.kind)}</strong><small>{String(row.created_at)} · {row.resolved ? 'Resolved' : row.acknowledged ? 'Acknowledged' : 'New'}</small></span><Badge>{String(row.severity)}</Badge></summary>
        <div className="prediction-body"><pre>{JSON.stringify(row.evidence, null, 2)}</pre>
          {company.role !== 'VIEWER' && !row.resolved && <div className="inline-actions">
            {!row.acknowledged && <Action run={async () => { await api('/notifications/' + row.id, company.id, 'PATCH', {}); data.refresh() }}>Acknowledge</Action>}
            <Action run={async () => { await api('/notifications/' + row.id, company.id, 'PATCH', { resolve: true }); data.refresh() }}>Resolve</Action></div>}</div></details>)}</div> : <Empty>No monitoring alerts.</Empty>}
    </Panel>
  </Page>
}

export function Reports({ company }: { company: Membership }) {
  const report = useData<RecordRow[]>('/reports', company.id)
  const [machine, setMachine] = useState('')
  const hours = useData<RecordRow[]>(machine ? '/reports/hourly?machine=' + machine : '', company.id)
  return <Page title="Reports & analytics" description="Review seven-day fleet aggregates from archived MySQL telemetry.">
    <Panel title="Seven-day sensor summary" action={<button className="button secondary small" onClick={() => download('machineiot-report.json', report.data || [])}><Download size={15} /> Export</button>}>
      <ErrorBox error={report.error} /><Records rows={report.data || []} columns={[[ 'name','Machine'],['readings','Telemetry samples'],['mean_temperature','Mean temperature (°C)'],['mean_vibration','Mean vibration (m/s² RMS)']]} />
    </Panel>
    <Panel title="Hourly sensor aggregates" subtitle="Aggregated measurement windows by source">
      <div className="filters"><label className="field">Machine<select value={machine} onChange={event => setMachine(event.target.value)}><option value="">Select machine</option>
        {report.data?.map(row => <option key={String(row.id)} value={String(row.id)}>{String(row.name)}</option>)}</select></label></div>
      <ErrorBox error={hours.error} /><Records rows={hours.data || []} columns={[[ 'hour_start','Hour (UTC)'],['source','Source'],['samples','Samples'],
        ['mean_temperature','Mean temperature'],['mean_vibration','Mean vibration'],['mean_sound','Mean acoustic']]} />
    </Panel>
  </Page>
}

export function Employees({ company }: { company: Membership }) {
  const [code, setCode] = useState('')
  const list = useData<RecordRow[]>(company.role === 'ADMIN' ? '/employees' : '', company.id)
  if (company.role !== 'ADMIN') return <Empty>Company administrator access is required.</Empty>
  return <Page title="Employees" description="Invite an employee by verified email and manage their company access.">
    <Panel title="Invite employee"><ActionForm label="Create invitation" submit={async fields => {
      const result = await api<{ code: string }>('/invitations', company.id, 'POST', fields); setCode(result.code)
    }}><Field label="Employee email" name="email" type="email" required />
      <Field label="Role" name="role" options={[[ 'VIEWER','Viewer'],['TECHNICIAN','Maintenance technician'],['ADMIN','Company administrator']]} /></ActionForm>
      {code && <div className="callout"><p>Share this one-time invitation with the verified recipient. It expires in 48 hours.</p>
        <Action run={async () => { const url = new URL('/join', window.location.origin); url.searchParams.set('code', code); await navigator.clipboard.writeText(url.toString()) }}><Clipboard size={15} /> Copy invitation link</Action><code>{code}</code></div>}
    </Panel>
    <Panel title="Company members"><ErrorBox error={list.error} />
      <Records rows={list.data || []} columns={[[ 'email','Email'],['role','Role'],['active','Access']]} actions={row =>
        <Action destructive={row.active === true} run={async () => { await api('/employees/' + row.uid, company.id, 'PATCH', { active: !row.active }); list.refresh() }}>{row.active ? 'Suspend' : 'Restore'}</Action>} />
    </Panel>
  </Page>
}

export function Settings({ company, reload }: { company: Membership; reload: () => void }) {
  const [saved, setSaved] = useState(false)
  return <Page title="Company settings"><Panel title="Workspace identity">
    {company.role === 'ADMIN' ? <ActionForm label="Save settings" submit={async fields => { await api('/settings', company.id, 'PATCH', fields); setSaved(true); reload() }}>
      <Field label="Company name" name="name" initial={company.name} required />
    </ActionForm> : <div className="callout">{company.name}</div>}
    {saved && <div className="callout">Company settings saved.</div>}
  </Panel></Page>
}

const platformSections: Record<string, { title: string; endpoint: string; columns: Array<[string,string]> }> = {
  overview: { title: 'Platform overview', endpoint: 'companies', columns: [['name','Company'],['active','Status'],['created_at','Registered']] },
  companies: { title: 'Company management', endpoint: 'companies', columns: [['name','Company'],['active','Status'],['created_at','Registered']] },
  devices: { title: 'Platform devices', endpoint: 'devices', columns: [['hardware_id','Hardware identifier'],['label','Label'],['active','Status'],['created_at','Registered']] },
  audit: { title: 'Platform audit logs', endpoint: 'audit', columns: [['action','Action'],['actor','Actor'],['resource_id','Resource'],['created_at','Time']] },
}

export function Platform({ section }: { section: string }) {
  const definition = platformSections[section]
  const data = useData<RecordRow[]>(definition ? '/platform/' + definition.endpoint : '')
  const status = useData<{ database: number }>(section === 'status' ? '/platform/status' : '', undefined, 5000)
  const [transferred, setTransferred] = useState(false)
  if (section === 'status') return <Page title="System status"><Panel title="Database readiness"><ErrorBox error={status.error} /><div className="callout"><Badge>{status.data?.database === 1 ? 'Online' : 'Awaiting connection'}</Badge></div></Panel></Page>
  if (!definition) return <Empty>Platform section unavailable.</Empty>
  return <Page title={definition.title} description="Platform administration and availability.">
    {section === 'devices' && <Panel title="Register platform hardware"><ActionForm label="Register device" submit={async fields => {
      await api('/platform/devices', undefined, 'POST', fields); data.refresh()
    }}><Field label="Hardware identifier" name="hardwareId" required /><Field label="Device label" name="label" required /></ActionForm></Panel>}
    {section === 'devices' && <Panel title="Transfer physical hardware">
      <p>Confirm authorization from both companies. The source administrator must disable the device and the destination must register a new physical device. Existing readings stay with the source company.</p>
      <ActionForm label="Transfer hardware" submit={async fields => {
        setTransferred(false)
        if (!window.confirm('Transfer this hardware and revoke both existing pairing codes?')) return
        await api('/platform/devices/transfer', undefined, 'POST', fields)
        setTransferred(true)
      }}><Field label="Disabled source device UUID" name="sourceDeviceId" required /><Field label="New destination device UUID" name="targetDeviceId" required /></ActionForm>
      {transferred && <p role="status">Hardware transferred. The destination administrator can issue a fresh pairing code.</p>}
    </Panel>}
    <Panel title={definition.title}><ErrorBox error={data.error} />
    <Records rows={data.data || []} columns={definition.columns} actions={section === 'companies' ? row =>
      <Action destructive={row.active === true} run={async () => { await api('/platform/companies/' + row.id, undefined, 'PATCH', { active: !row.active }); data.refresh() }}>{row.active ? 'Suspend company' : 'Activate company'}</Action>
      : section === 'devices' ? row => <Action destructive={row.active === true} run={async () => {
        await api('/platform/devices', undefined, 'POST', { hardwareId: row.hardware_id, label: row.label, active: !row.active }); data.refresh()
      }}>{row.active ? 'Disable hardware' : 'Enable hardware'}</Action> : undefined} /></Panel></Page>
}
