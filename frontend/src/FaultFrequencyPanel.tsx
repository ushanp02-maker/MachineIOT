import { useState } from 'react'
import type { RecordRow } from './domain'
import { Panel } from './ui'
import { getFaultFrequency } from './faultFrequency'

function conditionColor(condition: string) {
  if (condition === 'Critical') return '#ef4444'
  if (condition === 'Warning') return '#f59e0b'
  if (condition === 'Inspection recommended') return '#3b82f6'
  return '#64748b'
}

export function FaultFrequencyPanel({
  rows,
}: {
  rows: RecordRow[]
}) {
  const [days, setDays] = useState(14)
  const result = getFaultFrequency(rows, days)

  const stats = [
    { label: 'Total events', count: result.total },
    { label: 'Critical', count: result.critical },
    { label: 'Warning', count: result.warning },
    { label: 'Inspection recommended', count: result.inspection },
  ]

  return (
    <Panel
      title="Fault Frequency Analysis"
      subtitle="Recorded fault events by condition"
    >
      <div style={{ padding: '0 18px 18px' }}>
        <div className="chart-toolbar">
          <label className="field">
            Analysis period
            <select
              aria-label="Fault analysis period"
              value={days}
              onChange={event => setDays(Number(event.target.value))}
            >
              <option value={7}>Last 7 days</option>
              <option value={14}>Last 14 days</option>
              <option value={30}>Last 30 days</option>
            </select>
          </label>
        </div>

        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: 12,
          marginBottom: 20,
        }}>
          {stats.map(stat => (
            <div className="stat" key={stat.label}>
              <span>{stat.label}</span>
              <strong style={{
                color: stat.label === 'Total events'
                  ? undefined
                  : conditionColor(stat.label),
              }}>
                {stat.count}
              </strong>
            </div>
          ))}
        </div>

        {result.total === 0 ? (
          <div className="callout">
            <strong>No fault events available</strong>
            <p>No recorded events found in the selected period.</p>
          </div>
        ) : (
          <>
            <h3>Fault distribution</h3>

            <div style={{ display: 'grid', gap: 16 }}>
              {result.distribution.map(item => (
                <div key={item.condition}>
                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 8,
                    marginBottom: 6,
                  }}>
                    <strong>{item.condition}</strong>
                    <span>
                      {item.count} events ({item.percentage.toFixed(1)}%)
                    </span>
                  </div>

                  <div style={{
                    height: 12,
                    background: '#94a3b833',
                    borderRadius: 6,
                    overflow: 'hidden',
                  }}>
                    <div style={{
                      height: '100%',
                      width: `${item.percentage}%`,
                      background: conditionColor(item.condition),
                      borderRadius: 6,
                    }} />
                  </div>
                </div>
              ))}
            </div>

            <div className="callout" style={{ marginTop: 20 }}>
              <strong>
                {result.mostFrequent.length > 1
                  ? 'Most frequent conditions (tie)'
                  : 'Most frequent condition'}
              </strong>

              {result.mostFrequent.map(item => (
                <p key={item.condition}>
                  {item.condition} - {item.count} events
                  ({item.percentage.toFixed(1)}%)
                </p>
              ))}
            </div>
          </>
        )}
      </div>
    </Panel>
  )
}
