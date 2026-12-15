import { MaintenanceMachinePicker } from './MaintenanceMachinePicker'
import { MaintenancePerformancePanel } from './MaintenancePerformancePanel'
import { MaintenanceCountdownPanel } from './MaintenanceCountdownPanel'
import { ReportCoverage } from './ReportCoveragePanel'
import { matchesNotificationDate } from './notificationDate'
import { ReportDatePicker } from './ReportDatePicker'
import { downloadPdf } from './pdfExport'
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
  const [createFormKey, setCreateFormKey] = useState(0)
  const [selected, setSelected] = useState<RecordRow>()
  const [editingTask, setEditingTask] = useState<RecordRow>()
  const [deletingTask, setDeletingTask] = useState('')
  const [taskActionError, setTaskActionError] = useState('')
  const admin = company.role === 'ADMIN'
  const items = tasks.data || []
  const [recordSearch, setRecordSearch] = useState('')
  const [appliedRecordSearch, setAppliedRecordSearch] = useState('')
  const [taskSearch, setTaskSearch] = useState('')
  const [appliedTaskSearch, setAppliedTaskSearch] = useState('')
  const [priorityFilter, setPriorityFilter] = useState('ALL')
  const [taskStatusFilter, setTaskStatusFilter] = useState('ALL')

  const taskQuery = appliedTaskSearch.trim().toLowerCase()

  const filteredTasks = items.filter(row =>
    (priorityFilter === 'ALL' || row.priority === priorityFilter) &&
    (taskStatusFilter === 'ALL' || row.status === taskStatusFilter) &&
    [row.title, row.machine_name].some(value =>
      String(value ?? '').toLowerCase().includes(taskQuery)
    )
  )


  const recordQuery = appliedRecordSearch.trim().toLowerCase()

  const filteredRecords = items.filter(row =>
    [row.machine_name, row.title, row.kind, row.notes].some(value =>
      String(value ?? '').toLowerCase().includes(recordQuery)
    )
  )
  const exportRecordsCsv = () => {
    const columns = [
      ['machine_name', 'Machine'],
      ['title', 'Task'],
      ['kind', 'Work type'],
      ['notes', 'Notes'],
      ['created_at', 'Recorded']
    ]

    const escapeCsv = (value: unknown) => {
      let text = String(value ?? '')
      if (/^\s*[=+\-@]|^[\t\r\n]/.test(text)) {
        text = "'" + text
      }
      return '"' + text.replace(/"/g, '""') + '"'
    }

    const csv = [
      columns.map(([, label]) => escapeCsv(label)).join(','),
      ...filteredRecords.map(row =>
        columns.map(([key]) => escapeCsv(row[key])).join(',')
      )
    ].join('\r\n')

    const blob = new Blob(['\uFEFF', csv], {
      type: 'text/csv;charset=utf-8;'
    })

    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'maintenance-records-' +
      new Date().toISOString().slice(0, 10) + '.csv'
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const proposed = predictions.data?.filter(p => p.result.actions.length).filter((p, i, list) => list.findIndex(other => other.machine_id === p.machine_id) === i) || []
  const picked = proposed.find(p => p.machine_id === suggestion)
  return <Page title={section === 'calendar' ? 'Maintenance calendar' : section === 'records' ? 'Maintenance records' : 'Maintenance tasks'}
    description={section === 'calendar' ? 'Upcoming and completed work grouped by scheduled date.' : 'Track inspections, repairs, and servicing for company assets.'}>
    <ErrorBox error={tasks.error} />
    {section === 'tasks' && !tasks.error && tasks.data && <div style={{
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))',
      gap: 12,
      marginBottom: 16
    }}>
      {[
        { label: 'Total tasks', count: items.length, color: '#2563eb' },
        { label: 'Open tasks', count: items.filter(row => row.status === 'OPEN').length, color: '#dc2626' },
        { label: 'In progress', count: items.filter(row => row.status === 'IN_PROGRESS').length, color: '#d97706' },
        { label: 'Completed', count: items.filter(row => row.status === 'COMPLETED').length, color: '#16a34a' }
      ].map(item => (
        <div key={item.label} style={{
          background: '#ffffff',
          border: '1px solid #dce5f0',
          borderRadius: 10,
          padding: 16
        }}>
          <div style={{ fontSize: 13, color: '#64748b' }}>
            {item.label}
          </div>
          <strong style={{ fontSize: 28, color: item.color }}>
            {item.count}
          </strong>
        </div>
      ))}
    </div>}



    {section === 'tasks' && admin &&
      <Panel title="Create maintenance task">
        <div className="maintenance-create">
          <ActionForm key={createFormKey} label="Create task" submit={async fields => {
            if (!fields.machineId) {
              throw new Error('Select a registered machine.')
            }
            await api('/tasks', company.id, 'POST', fields)
            setSuggestion('')
            setCreateFormKey(key => key + 1)
            tasks.refresh()
          }}>
            <MaintenanceMachinePicker
              machines={assets.data || []}
              onSelect={setSuggestion} />

            <label className="field">
              Task title
              <input name="title"
                placeholder="Enter maintenance task..."
                required maxLength={160} />
              {picked && <small style={{ color: '#64748b' }}>
                AI suggestion: {picked.result.actions[0]}
              </small>}
            </label>

            <Field label="Priority" name="priority"
              initial="NORMAL"
              options={['LOW','NORMAL','HIGH','URGENT'].map(p => [p,p])} />

            <Field label="Due date" name="dueDate" type="date" />

            <Field label="Technician" name="assignee"
              options={[[ '', 'Unassigned'],...(employees.data || [])
                .filter(e => e.active && e.role !== 'VIEWER')
                .map(e => [String(e.uid),String(e.email)] as [string,string])]} />
          </ActionForm>
        </div>
      </Panel>}
    {section === 'calendar' ? <Panel title="Scheduled work">
      {items.some(row => row.due_date) ? [...new Set(items.filter(row => row.due_date).map(row => String(row.due_date)))].sort().map(day =>
        <div className="calendar-day" key={day}><h3>{day}</h3><Records rows={items.filter(row => row.due_date === day)} columns={[[ 'title','Task'],['machine_name','Machine'],['status','Status'],['technician','Technician']]} /></div>) : <Empty>No scheduled work.</Empty>}
    </Panel> : <Panel title={section === 'records' ? 'Completed work and inspection notes' : 'Task list'}>
      {section === 'tasks' && <>
        <form
          className="filters"
          style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}
          onSubmit={event => {
            event.preventDefault()
            setAppliedTaskSearch(taskSearch)
          }}
        >
          <label className="field" style={{ width: 320, maxWidth: '100%' }}>
            Search maintenance tasks
            <input
              type="search"
              placeholder="Search by task or machine name..."
              value={taskSearch}
              onChange={event => {
                setTaskSearch(event.target.value)
                if (!event.target.value.trim()) setAppliedTaskSearch('')
              }}
            />
          </label>

          <label className="field">
            Filter by priority
            <select
              value={priorityFilter}
              onChange={event => setPriorityFilter(event.target.value)}
            >
              <option value="ALL">All priorities</option>
              <option value="LOW">Low</option>
              <option value="NORMAL">Normal</option>
              <option value="HIGH">High</option>
              <option value="URGENT">Urgent</option>
            </select>
          </label>

          <label className="field">
            Filter by status
            <select
              value={taskStatusFilter}
              onChange={event => setTaskStatusFilter(event.target.value)}
            >
              <option value="ALL">All statuses</option>
              <option value="OPEN">Open</option>
              <option value="IN_PROGRESS">In progress</option>
              <option value="COMPLETED">Completed</option>
            </select>
          </label>

          <button type="submit" className="button primary">
            Search
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setTaskSearch('')
              setAppliedTaskSearch('')
              setPriorityFilter('ALL')
              setTaskStatusFilter('ALL')
            }}
          >
            Reset filters
          </button>
        </form>

        <p style={{ padding: '0 18px 12px', fontSize: 13 }}>
          Showing {filteredTasks.length} of {items.length} tasks
        </p>
      </>}

      {section === 'records' && <>
        <form
          className="filters"
          style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}
          onSubmit={event => {
            event.preventDefault()
            setAppliedRecordSearch(recordSearch)
          }}
        >
          <label className="field" style={{ width: 320, maxWidth: '100%' }}>
            Search maintenance records
            <input
              type="search"
              placeholder="Search machine, task, work type or notes..."
              value={recordSearch}
              onChange={event => {
                setRecordSearch(event.target.value)
                if (!event.target.value.trim()) setAppliedRecordSearch('')
              }}
            />
          </label>

          <button type="submit" className="button primary">
            Search
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setRecordSearch('')
              setAppliedRecordSearch('')
            }}
          >
            Reset filters
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={!filteredRecords.length || Boolean(tasks.error)}
            onClick={exportRecordsCsv}
          >
            Export CSV
          </button>
        </form>

        <p style={{ padding: '0 18px 12px', fontSize: 13 }}>
          Showing {filteredRecords.length} of {items.length} records
        </p>
      </>}

      {section === 'records' && filteredRecords.length === 0
        ? <Empty>{items.length ? 'No matching maintenance records.' : 'No maintenance records.'}</Empty>
        : section === 'tasks' && filteredTasks.length === 0
        ? <Empty>{items.length ? 'No matching maintenance tasks.' : 'No maintenance tasks.'}</Empty>
        : <Records rows={section === 'records' ? filteredRecords : filteredTasks} columns={section === 'records' ? [[ 'machine_name','Machine'],['title','Task'],['kind','Work type'],['notes','Notes'],['created_at','Recorded']] :
        [[ 'title','Task'],['machine_name','Machine'],['priority','Priority'],['due_date','Due date'],['status','Status'],['technician','Technician']]}
        actions={section === 'tasks' && company.role !== 'VIEWER' ? row =>
          row.status !== 'COMPLETED' && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {(admin || (company.role === 'TECHNICIAN' &&
                row.assignee === profile.uid)) &&
                <button type="button"
                  className="button secondary small"
                  onClick={() => {
                    setEditingTask(admin ? row : undefined)
                    setSelected(admin ? undefined : row)
                  }}>Edit</button>}

{admin && <button type="button"
                className="button secondary small"
                style={{ color: '#dc2626', borderColor: '#fecaca' }}
                disabled={Boolean(deletingTask)}
                onClick={async () => {
                  if (!window.confirm('Delete task: ' + String(row.title) + '?')) return
                  setDeletingTask(String(row.id))
                  setTaskActionError('')
                  try {
                    await api('/tasks/' + row.id, company.id, 'DELETE')
                    setEditingTask(undefined)
                    setSelected(undefined)
                    tasks.refresh()
                  } catch (error) {
                    setTaskActionError(error instanceof Error ? error.message : 'Delete failed')
                  } finally {
                    setDeletingTask('')
                  }
                }}>{deletingTask === String(row.id) ? 'Deleting...' : 'Delete'}</button>}
            </div>
          ) : undefined} />}
    </Panel>}
    {section === 'tasks' && !tasks.loading && !tasks.error && tasks.data && (
      <>
        <details className="panel" style={{ padding: 18 }}>
          <summary style={{ fontWeight: 700, cursor: 'pointer' }}>
            Maintenance Countdown
          </summary>
          <div style={{ marginTop: 16 }}>
            <MaintenanceCountdownPanel rows={items} />
          </div>
        </details>

        <details className="panel" style={{ padding: 18 }}>
          <summary style={{ fontWeight: 700, cursor: 'pointer' }}>
            Maintenance Performance Summary
          </summary>
          <div style={{ marginTop: 16 }}>
            <MaintenancePerformancePanel key={company.id} rows={items} />
          </div>
        </details>
      </>
    )}

    {section === 'tasks' && taskActionError &&
      <div role="alert" style={{ color: '#dc2626', padding: 12 }}>
        {taskActionError}
      </div>}

    {section === 'tasks' && (editingTask || selected) &&
      <div className="maintenance-modal-backdrop">
        <section className="maintenance-modal"
          role="dialog" aria-modal="true"
          aria-label="Edit maintenance task">
          <div className="maintenance-modal-header">
            <h2>Edit maintenance task</h2>
            <button type="button"
              className="button secondary small"
              aria-label="Close"
              onClick={() => {
                setEditingTask(undefined)
                setSelected(undefined)
              }}>Close</button>
          </div>

          {admin && <div className="maintenance-modal-tabs">
            <button type="button"
              className={'button ' + (editingTask ? 'primary' : 'secondary')}
              onClick={() => {
                setEditingTask(editingTask || selected)
                setSelected(undefined)
              }}>Task details</button>

            <button type="button"
              className={'button ' + (selected ? 'primary' : 'secondary')}
              onClick={() => {
                setSelected(selected || editingTask)
                setEditingTask(undefined)
              }}>Work status</button>
          </div>}

    {section === 'tasks' && admin && editingTask &&
      <Panel title={'Edit ' + editingTask.title}>
        <ActionForm key={String(editingTask.id)}
          label="Save changes"
          submit={async fields => {
            await api('/tasks/' + editingTask.id + '/details',
              company.id, 'PATCH', fields)
            setEditingTask(undefined)
            tasks.refresh()
          }}>
          <Field label="Task title" name="title"
            initial={String(editingTask.title ?? '')} required />

          <MaintenanceMachinePicker
            machines={assets.data || []}
            initial={String(editingTask.machine_id ?? '')} />

          <Field label="Priority" name="priority"
            initial={String(editingTask.priority ?? 'NORMAL')}
            options={['LOW','NORMAL','HIGH','URGENT'].map(p => [p,p])} />

          <Field label="Due date" name="dueDate" type="date"
            initial={String(editingTask.due_date ?? '').slice(0,10)} />

          <Field label="Technician" name="assignee"
            initial={String(editingTask.assignee ?? '')}
            options={[[ '', 'Unassigned'],...(employees.data || [])
              .filter(e => e.active && e.role !== 'VIEWER')
              .map(e => [String(e.uid),String(e.email)] as [string,string])]} />
        </ActionForm>

        <div style={{ padding: '0 18px 18px' }}>
          <button type="button" className="button secondary"
            onClick={() => setEditingTask(undefined)}>Cancel</button>
        </div>
      </Panel>}

    {selected && <Panel title={'Update ' + selected.title}><ActionForm key={String(selected.id)} label="Save task update" submit={async fields => {
      const payload = fields.notes ? fields : { status: fields.status }
      await api('/tasks/' + selected.id, company.id, 'PATCH', payload); setSelected(undefined); tasks.refresh()
    }}><Field label="Status" name="status" initial={selected.status} options={['OPEN','IN_PROGRESS','COMPLETED'].map(s => [s,s.replaceAll('_',' ')])} />
      <Field label="Work type" name="kind" options={['INSPECTION','REPAIR','SERVICE'].map(s => [s,s])} /><Field label="Technician notes" name="notes" type="textarea" /></ActionForm></Panel>}
        </section>
      </div>}
  </Page>
}

export function Notifications({ company }: { company: Membership }) {
  const data = useData<RecordRow[]>('/notifications', company.id, 10000)
  const [severity, setSeverity] = useState('ALL')
  const [status, setStatus] = useState('ALL')
  const [search, setSearch] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  const searchQuery = appliedSearch.trim().toLowerCase()

  const notifications = data.data || []

  const filteredNotifications = notifications.filter(row => {
    const rowStatus = row.resolved
      ? 'RESOLVED'
      : row.acknowledged
        ? 'ACKNOWLEDGED'
        : 'NEW'

    const matchesDate = matchesNotificationDate(
      row.created_at, fromDate, toDate
    )

    return (
      matchesDate &&
      (severity === 'ALL' || row.severity === severity) &&
      (status === 'ALL' || rowStatus === status) &&
      String(row.kind ?? '').toLowerCase().includes(searchQuery)
    )
  })

  return <Page title="Notifications" description="Review, acknowledge, and resolve monitoring and maintenance alerts.">
    <div style={{
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))',
      gap: 12,
      marginBottom: 16
    }}>
      {[
        { label: 'Total notifications', count: notifications.length, color: '#2563eb' },
        { label: 'Critical alerts', count: notifications.filter(row => row.severity === 'CRITICAL').length, color: '#dc2626' },
        { label: 'New notifications', count: notifications.filter(row => !row.acknowledged && !row.resolved).length, color: '#d97706' },
        { label: 'Resolved', count: notifications.filter(row => row.resolved).length, color: '#16a34a' }
      ].map(item => (
        <div key={item.label} style={{
          background: '#ffffff',
          border: '1px solid #dce5f0',
          borderRadius: 10,
          padding: 16
        }}>
          <div style={{ fontSize: 13, color: '#64748b' }}>
            {item.label}
          </div>
          <strong style={{ fontSize: 28, color: item.color }}>
            {item.count}
          </strong>
        </div>
      ))}
    </div>
    <Panel title="Alert inbox"><ErrorBox error={data.error} />
      <form
        className="filters"
        style={{ display: 'flex', alignItems: 'flex-end', gap: 10, flexWrap: 'wrap', background: '#f7faff', padding: 16, margin: '0 17px 16px', borderRadius: 10, border: '1px solid #dce5f0' }}
        onSubmit={event => {
          event.preventDefault()
          setAppliedSearch(search)
        }}
      >
        <label className="field" style={{ flex: '1 1 260px', minWidth: 0, maxWidth: '100%' }}>
          Search notifications
          <input
            type="search"
            placeholder="Search by notification name..." style={{ width: "100%", minHeight: 38 }}
            value={search}
            onChange={event => {
              setSearch(event.target.value)
              if (!event.target.value.trim()) setAppliedSearch('')
            }}
          />
        </label>

        <button type="submit" className="button primary">
          Search
        </button>
        <button
          type="button"
          className="button secondary"
          onClick={() => {
            setSearch('')
            setAppliedSearch('')
            setSeverity('ALL')
            setStatus('ALL')
            setFromDate('')
            setToDate('')
          }}
        >
          Reset filters
        </button>
      </form>
      <div className="filters"
        style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>

        <label className="field">
          Severity
          <select value={severity}
            onChange={event => setSeverity(event.target.value)}>
            <option value="ALL">All severities</option>
            <option value="CRITICAL">Critical</option>
            <option value="WARNING">Warning</option>
          </select>
        </label>

        <label className="field">
          Status
          <select value={status}
            onChange={event => setStatus(event.target.value)}>
            <option value="ALL">All statuses</option>
            <option value="NEW">New</option>
            <option value="ACKNOWLEDGED">Acknowledged</option>
            <option value="RESOLVED">Resolved</option>
          </select>
        </label>

        <label className="field">
          From date (UTC)
          <input
            type="date"
            value={fromDate}
            max={toDate || undefined}
            onChange={event => {
              const value = event.target.value
              setFromDate(value)
              if (value && toDate && value > toDate) {
                setToDate(value)
              }
            }}
          />
        </label>

        <label className="field">
          To date (UTC)
          <input
            type="date"
            value={toDate}
            min={fromDate || undefined}
            onChange={event => {
              const value = event.target.value
              setToDate(value)
              if (value && fromDate && value < fromDate) {
                setFromDate(value)
              }
            }}
          />
        </label>

      </div>

      <p style={{ padding: '0 18px 12px', fontSize: 13 }}>
        Showing {filteredNotifications.length} of {notifications.length} notifications
      </p>

      {filteredNotifications.length ? <div className="prediction-list" style={{ display: "grid", gap: 12, padding: "0 17px 17px" }}>{filteredNotifications.map(row => <details key={String(row.id)} style={{ border: "1px solid #dce5f0", borderRadius: 10, overflow: "hidden" }}><summary><span><strong>{String(row.kind)}</strong><small>{String(row.created_at)} · {row.resolved ? 'Resolved' : row.acknowledged ? 'Acknowledged' : 'New'}</small></span><Badge>{String(row.severity)}</Badge></summary>
        <div className="prediction-body"><pre>{JSON.stringify(row.evidence, null, 2)}</pre>
          {company.role !== 'VIEWER' && !row.resolved && <div className="inline-actions">
            {!row.acknowledged && <Action run={async () => { await api('/notifications/' + row.id, company.id, 'PATCH', {}); data.refresh() }}>Acknowledge</Action>}
            <Action run={async () => { await api('/notifications/' + row.id, company.id, 'PATCH', { resolve: true }); data.refresh() }}>Resolve</Action></div>}</div></details>)}</div> : <Empty>
        <div style={{ textAlign: 'center', padding: '20px 10px' }}>
          <strong style={{ fontSize: 16, color: '#334155' }}>
            {notifications.length ? 'No matching notifications' : 'No notifications yet'}
          </strong>
          <p style={{ marginTop: 8, color: '#64748b' }}>
            {notifications.length
              ? 'Try another search or reset your filters.'
              : 'New machine alerts will appear here.'}
          </p>
        </div>
      </Empty>}
    </Panel>
  </Page>
}

export function Reports({ company }: { company: Membership }) {
  const today = new Date().toISOString().slice(0, 10)
  const earliest = new Date(Date.now() - 89 * 86400000).toISOString().slice(0, 10)

  const [from, setFrom] = useState(
    new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10)
  )
  const [to, setTo] = useState(today)
  const [period, setPeriod] = useState<{ from: string; to: string; machine: string } | null>(null)
  const [machine, setMachine] = useState('')
  const [selectedMachine, setSelectedMachine] = useState('')
  const machineList = useData<RecordRow[]>('/reports', company.id)

  const valid = !!from && !!to && from <= to && from >= earliest && to <= today

  const report = useData<RecordRow[]>(
    period
      ? '/reports/range?' + new URLSearchParams(period).toString()
      : '',
    company.id
  )

  const hours = useData<RecordRow[]>(
    machine ? '/reports/hourly?machine=' + machine : '',
    company.id
  )

  const rows = report.data || []
  const hasData = rows.some(row => Number(row.readings) > 0)

  return <Page title="Reports & analytics"
    description="Analyze machine performance within a selected date range.">

    <Panel title="Select report period">
      <div className="filters">
        <ReportDatePicker
          label="From Date"
          value={from}
          min={earliest}
          max={today}
          onChange={date => {
            setFrom(date)
            if (date > to) setTo(date)
          }}
        />

        <ReportDatePicker
          label="To Date"
          value={to}
          min={from || earliest}
          max={today}
          onChange={setTo}
        />

        <label className="field">
          Select Machine
          <select
            value={selectedMachine}
            onChange={event => setSelectedMachine(event.target.value)}
            style={{ minWidth: 180, height: 38 }}>
            <option value="">All Machines</option>
            {machineList.data?.map(row =>
              <option key={String(row.id)} value={String(row.id)}>
                {String(row.name)}
              </option>
            )}
          </select>
        </label>

        <button className="button primary" style={{ alignSelf: 'flex-end', height: 38 }} disabled={!valid}
          onClick={() => {
            setPeriod({ from, to, machine: selectedMachine })
            setMachine('')
            report.refresh()
          }}>
          Generate Report
        </button>
      </div>

      <p style={{ fontSize: 12, color: '#64748b', padding: '0 17px 14px', margin: 0 }}>Select dates within the last 90 days.</p>

      {!valid && <p role="alert">
        Please select a valid date range.
      </p>}
    </Panel>

    {period && <Panel title="Sensor summary"
      subtitle={period.from + ' to ' + period.to + ' (UTC)'}
      action={<details style={{ position: 'relative' }}>
        <summary className="button secondary small"
          style={{ cursor: 'pointer', listStyle: 'none' }}>
          <Download size={15} /> Export
        </summary>

        <div style={{
          position: 'absolute', right: 0, top: '100%',
          zIndex: 20, display: 'grid', gap: 6, padding: 8,
          background: 'white', border: '1px solid #cbd5e1',
          borderRadius: 8, minWidth: 170
        }}>
          <button className="button secondary small"
            disabled={report.loading || !!report.error || !hasData}
            onClick={() => download('machineiot-report.json', {
              company: company.name,
              from: period.from,
              to: period.to,
              timezone: 'UTC',
              rows
            })}>
            Download JSON
          </button>

          <button className="button secondary small"
            disabled={report.loading || !!report.error || !hasData}
            onClick={() => downloadPdf(company.name, rows, period)}>
            Download PDF
          </button>
        </div>
      </details>}>

      <ErrorBox error={report.error} />

      {!report.loading && !report.error && report.data && (
        <ReportCoverage
          rows={rows}
          from={period.from}
          to={period.to}
        />
      )}

      {report.loading ? <p>Loading report...</p>
        : !report.error && !hasData
          ? <p>No data available for the selected period.</p>
          : <Records rows={rows} columns={[
              ['name', 'Machine'],
              ['readings', 'Telemetry samples'],
              ['mean_temperature', 'Mean temperature (C)'],
              ['mean_vibration', 'Mean vibration (m/s2 RMS)'],
              ['mean_sound', 'Mean Sound (RMS)']
            ]} />}
    </Panel>}

    <Panel title="Hourly sensor aggregates"
      subtitle="Recent measurement windows by source (independent of report dates)">
      <div className="filters">
        <label className="field">Machine
          <select value={machine}
            onChange={event => setMachine(event.target.value)}>
            <option value="">Select machine</option>
            {rows.map(row => <option key={String(row.id)}
              value={String(row.id)}>{String(row.name)}</option>)}
          </select>
        </label>
      </div>

      <ErrorBox error={hours.error} />
      <Records rows={hours.data || []} columns={[
        ['hour_start', 'Hour (UTC)'],
        ['source', 'Source'],
        ['samples', 'Samples'],
        ['mean_temperature', 'Mean temperature'],
        ['mean_vibration', 'Mean vibration'],
        ['mean_sound', 'Mean Sound (RMS)']
      ]} />
    </Panel>
  </Page>
}

export function Employees({ company }: { company: Membership }) {
  const [code, setCode] = useState('')
  const [search, setSearch] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('ALL')
  const [accessFilter, setAccessFilter] = useState('ALL')
  const list = useData<RecordRow[]>(company.role === 'ADMIN' ? '/employees' : '', company.id)
  const members = list.data || []
  const query = appliedSearch.trim().toLowerCase()

  const filteredMembers = members.filter(row =>
    (roleFilter === 'ALL' || row.role === roleFilter) &&
    (
      accessFilter === 'ALL' ||
      (accessFilter === 'ACTIVE' && row.active === true) ||
      (accessFilter === 'SUSPENDED' && row.active === false)
    ) &&
    (
      String(row.name ?? '').toLowerCase().includes(query) ||
      String(row.email ?? '').toLowerCase().includes(query)
    )
  )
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
    <form
        className="filters"
        style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}
        onSubmit={event => {
          event.preventDefault()
          setAppliedSearch(search)
        }}
      >
        <label className="field" style={{ width: 320, maxWidth: '100%' }}>
          Search employees
          <input
            type="search"
            placeholder="Search by name or email..."
            value={search}
            onChange={event => {
              setSearch(event.target.value)
              if (!event.target.value.trim()) setAppliedSearch('')
            }}
          />
        </label>
        <label className="field">
          Filter by role
          <select
            value={roleFilter}
            onChange={event => setRoleFilter(event.target.value)}
          >
            <option value="ALL">All roles</option>
            <option value="ADMIN">Administrator</option>
            <option value="TECHNICIAN">Maintenance technician</option>
            <option value="VIEWER">Viewer</option>
          </select>
        </label>

        <label className="field">
          Access status
          <select
            value={accessFilter}
            onChange={event => setAccessFilter(event.target.value)}
          >
            <option value="ALL">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="SUSPENDED">Suspended</option>
          </select>
        </label>

        <button type="submit" className="button primary">
          Search
        </button>
        <button
          type="button"
          className="button secondary"
          onClick={() => {
            setSearch('')
            setAppliedSearch('')
            setRoleFilter('ALL')
            setAccessFilter('ALL')
          }}
        >
          Reset filters
        </button>
      </form>
      <p style={{ padding: '0 18px 12px', fontSize: 13 }}>
        Showing {filteredMembers.length} of {members.length} employees
      </p>
      <Records rows={filteredMembers} columns={[[ 'email','Email'],['role','Role'],['active','Access']]} actions={row =>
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
