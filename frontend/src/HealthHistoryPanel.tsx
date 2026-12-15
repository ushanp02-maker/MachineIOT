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
    score === null ? 'N/A' : score.toFixed(1)

  const formatTime = (timestamp: number) =>
    new Date(timestamp).toLocaleString()

  const trendColor =
    history.trend === 'Improving' ? '#16a34a'
      : history.trend === 'Declining' ? '#dc2626'
      : 'inherit'

  return <Panel
    title="Machine Health History"
    subtitle="Historical AI health score estimates"
  >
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
      <span>
        Source: {synthetic ? 'Simulation' : 'Physical device'}
      </span>
    </div>

    {!history.points.length ? (
      <Empty>No valid health scores in the selected period.</Empty>
    ) : <>
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
        gap: 12,
        marginBottom: 20
      }}>
        {[
          ['Latest recorded', history.latest],
          ['Highest score', history.highest],
          ['Average score', history.average],
          ['Lowest score', history.lowest]
        ].map(([label, score]) => (
          <div className="stat" key={String(label)}>
            <span>{label}</span>
            <strong>{format(score as number | null)}/100</strong>
          </div>
        ))}
      </div>

      <div style={{ width: '100%', height: 280 }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={history.points}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
            <XAxis
              dataKey="timestamp"
              type="number"
              scale="time"
              domain={['dataMin', 'dataMax']}
              tickFormatter={timestamp =>
                new Date(timestamp).toLocaleDateString()
              }
            />
            <YAxis domain={[0, 100]} />
            <Tooltip labelFormatter={formatTime} />
            <Line
              type="linear"
              dataKey="score"
              name="Health score"
              stroke="#3b82f6"
              strokeWidth={2}
              dot={{ r: 3 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="callout">
        <strong style={{ color: trendColor }}>
          Score trend: {history.trend}
        </strong>
        {history.change !== null && (
          <p>
            Change: {history.change > 0 ? '+' : ''}
            {history.change.toFixed(1)} points
          </p>
        )}
        <p>Valid predictions: {history.points.length}</p>
      </div>
    </>}

    <small>
      Based on the latest 100 available prediction records.
      Full period coverage is not guaranteed.
      Scores are experimental estimates and may be affected
      by baseline or model changes.
    </small>
  </Panel>
}