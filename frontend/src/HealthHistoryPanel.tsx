import { useState } from 'react'
import {
  CartesianGrid, Line, LineChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis
} from 'recharts'
import type { Prediction } from './domain'
import { getHealthHistory } from './healthHistory'
import { Panel, Empty } from './ui'

type Props = {
  predictions: Prediction[]
  machineId: string
  synthetic: boolean
}

export function HealthHistoryPanel({
  predictions, machineId, synthetic
}: Props) {
  const [days, setDays] = useState(7)

  const history = getHealthHistory(
    predictions,
    machineId,
    synthetic ? 'synthetic' : 'device',
    days
  )

  const format = (score: number | null) =>
    score === null ? 'N/A' : `${score.toFixed(1)}/100`

  const formatTime = (timestamp: number) =>
    new Date(timestamp).toLocaleString()

  const first = history.points[0]?.timestamp
  const last = history.points[history.points.length - 1]?.timestamp

  const sameDay = first !== undefined &&
    last !== undefined &&
    new Date(first).toDateString() === new Date(last).toDateString()

  const formatAxis = (timestamp: number) =>
    sameDay
      ? new Date(timestamp).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        })
      : new Date(timestamp).toLocaleDateString([], {
          month: 'short',
          day: 'numeric',
        })

  const trendColor =
    history.trend === 'Improving' ? '#16a34a'
      : history.trend === 'Declining' ? '#dc2626'
      : 'inherit'

  const stats = [
    { label: 'Latest recorded', score: history.latest },
    { label: 'Highest score', score: history.highest },
    { label: 'Average score', score: history.average },
    { label: 'Lowest score', score: history.lowest },
  ]

  return (
    <Panel
      title="Machine Health History"
      subtitle="Experimental AI estimates - latest 100 records; coverage may be incomplete"
    >
      <div style={{ padding: '0 18px 18px' }}>
        <div className="chart-toolbar">
          <label className="field">
            Health history range
            <select
              value={days}
              onChange={event => setDays(Number(event.target.value))}
            >
              <option value={7}>Last 7 days</option>
              <option value={14}>Last 14 days</option>
              <option value={30}>Last 30 days</option>
            </select>
          </label>

          <span style={{
            background: '#94a3b81a',
            padding: '7px 12px',
            borderRadius: 6,
            fontSize: 12,
          }}>
            Source: {synthetic ? 'Simulation' : 'Physical device'}
          </span>
        </div>

        {!history.points.length ? (
          <Empty>No valid health scores in the selected period.</Empty>
        ) : (
          <>
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
              gap: 12,
              marginBottom: 20,
            }}>
              {stats.map(stat => (
                <div className="stat" key={stat.label}>
                  <span>{stat.label}</span>
                  <strong>{format(stat.score)}</strong>
                </div>
              ))}
            </div>

            {sameDay && first !== undefined && (
              <p style={{ fontSize: 12, opacity: 0.75 }}>
                Recorded on {new Date(first).toLocaleDateString()}
              </p>
            )}

            <div style={{ width: '100%', height: 280 }}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={history.points}
                  margin={{ top: 12, right: 20, bottom: 10, left: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    opacity={0.2}
                    vertical={false}
                  />

                  <XAxis
                    dataKey="timestamp"
                    type="number"
                    scale="time"
                    domain={['dataMin', 'dataMax']}
                    tickFormatter={formatAxis}
                    tickCount={6}
                    minTickGap={45}
                    tick={{ fontSize: 11 }}
                  />

                  <YAxis
                    domain={[0, 100]}
                    ticks={[0, 25, 50, 75, 100]}
                    tick={{ fontSize: 11 }}
                    width={42}
                  />

                  <Tooltip labelFormatter={formatTime} />

                  <Line
                    type="linear"
                    dataKey="score"
                    name="Health score"
                    stroke="#3b82f6"
                    strokeWidth={2}
                    dot={history.points.length <= 20 ? { r: 3 } : false}
                    activeDot={{ r: 5 }}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>

            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
              gap: 12,
              marginTop: 16,
            }}>
              <div className="stat">
                <span>Score trend</span>
                <strong style={{ color: trendColor }}>
                  {history.trend}
                </strong>
              </div>

              <div className="stat">
                <span>Score change</span>
                <strong>
                  {history.change === null
                    ? 'N/A'
                    : `${history.change > 0 ? '+' : ''}${history.change.toFixed(1)} pts`}
                </strong>
              </div>

              <div className="stat">
                <span>Valid predictions</span>
                <strong>{history.points.length}</strong>
              </div>
            </div>
          </>
        )}
      </div>
    </Panel>
  )
}
