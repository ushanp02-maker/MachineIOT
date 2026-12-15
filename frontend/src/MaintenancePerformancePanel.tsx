import { useState } from 'react'
import {
  PieChart, Pie, Cell, ResponsiveContainer, Tooltip
} from 'recharts'
import { getMaintenancePerformance } from './maintenancePerformance'
import { Panel, Empty } from './ui'

type Props = {
  rows: Record<string, unknown>[]
}

export function MaintenancePerformancePanel({ rows }: Props) {
  const [machine, setMachine] = useState('')

  const machines = [...new Set(
    rows.map(row => String(row.machine_name ?? ''))
      .filter(Boolean)
  )].sort()

  const selected = machines.includes(machine) ? machine : ''

  const filtered = selected
    ? rows.filter(row => row.machine_name === selected)
    : rows

  const summary = getMaintenancePerformance(filtered)

  const distribution = [
    { name: 'Completed', value: summary.completed, color: '#16a34a' },
    { name: 'In progress', value: summary.inProgress, color: '#2563eb' },
    { name: 'Open', value: summary.open, color: '#d97706' },
    { name: 'Other', value: summary.other, color: '#64748b' }
  ].filter(item => item.value > 0)

  const rate = summary.completionRate === null
    ? 'N/A'
    : `${summary.completionRate.toFixed(1)}%`

  return (
    <Panel
      title="Maintenance Performance Summary"
      subtitle="Task completion based on available records"
    >
      <div style={{ padding: '0 18px 18px' }}>
        <div className="chart-toolbar">
          <label className="field">
            Machine name
            <select
              value={selected}
              onChange={event => setMachine(event.target.value)}
            >
              <option value="">All machines</option>
              {machines.map(name => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </label>
        </div>

        {!summary.total ? (
          <Empty>No maintenance tasks available.</Empty>
        ) : (
          <>
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))',
              gap: 12
            }}>
              {[
                { label: 'Completion rate', value: rate },
                { label: 'Pending tasks', value: summary.pending },
                { label: 'Overdue tasks (UTC)', value: summary.overdue }
              ].map(item => (
                <div className="stat" key={item.label}>
                  <span>{item.label}</span>
                  <strong>{item.value}</strong>
                </div>
              ))}
            </div>

            <div style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 24,
              marginTop: 16
            }}>
              <div style={{
                flex: '1 1 220px',
                minWidth: 0,
                height: 230
              }}>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={distribution}
                      dataKey="value"
                      nameKey="name"
                      innerRadius="55%"
                      outerRadius="85%"
                      isAnimationActive={false}
                    >
                      {distribution.map(item => (
                        <Cell
                          key={item.name}
                          fill={item.color}
                        />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div style={{ flex: '1 1 180px' }}>
                <strong>Total tasks: {summary.total}</strong>

                {distribution.map(item => (
                  <div key={item.name} style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    marginTop: 12
                  }}>
                    <span style={{
                      width: 12,
                      height: 12,
                      borderRadius: '50%',
                      background: item.color
                    }} />
                    <span style={{ flex: 1 }}>{item.name}</span>
                    <strong>{item.value}</strong>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </Panel>
  )
}
