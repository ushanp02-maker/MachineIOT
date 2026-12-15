import type { Reading } from './domain'
import { getSensorDataQuality } from './sensorDataQuality'
import { Panel } from './ui'

type Props = {
  readings: Reading[]
  machineId: string
  synthetic: boolean
  rangeLabel: string
}

export function SensorDataQualityPanel({
  readings, machineId, synthetic, rangeLabel
}: Props) {
  const quality = getSensorDataQuality(
    readings, machineId, synthetic
  )

  const format = (percent: number | null) =>
    percent === null ? 'N/A' : percent.toFixed(1) + '%'

  const color = (percent: number) =>
    percent === 100 ? '#16a34a'
      : percent >= 80 ? '#d97706'
      : '#dc2626'

  return <Panel
    title="Sensor Data Quality"
    subtitle="Monitor sensor reading completeness"
  >
    <div style={{ padding: "0 18px 18px" }}>
<div style={{
      display: 'flex',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 12,
      marginBottom: 16
    }}>
      <span>Time range: {rangeLabel}</span>
      <span>
        Source: {synthetic ? 'Simulation' : 'Physical device'}
      </span>
    </div>

    {!quality.total ? (
      <div style={{
        padding: '24px 16px',
        background: 'rgba(128,128,128,0.07)',
        borderRadius: 10,
        textAlign: 'center',
        marginBottom: 16
      }}>
        <strong>No sensor data available</strong>
        <p style={{ margin: '6px 0 0', fontSize: 13, opacity: 0.7 }}>
          No readings found for the selected time range.
        </p>
      </div>
    ) : <>
      <div className="stat" style={{ marginBottom: 16 }}>
        <span>Overall data completeness</span>
        <strong style={{
          color: color(quality.overallCompleteness ?? 0)
        }}>
          {format(quality.overallCompleteness)}
        </strong>
        <small>
          {quality.validValues} of {quality.total * 3}
          {' '}expected sensor values
        </small>
      </div>

      {quality.sensors.map(sensor => (
        <div key={sensor.id} style={{ marginBottom: 18 }}>
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            marginBottom: 6
          }}>
            <strong>
              {sensor.id === 'sound' ? 'Sound' : sensor.title}
              {' '}Sensor
            </strong>
            <strong>{format(sensor.completeness)}</strong>
          </div>

          <div
            role="progressbar"
            aria-label={sensor.title + ' completeness'}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={sensor.completeness ?? 0}
            style={{
              height: 10,
              borderRadius: 8,
              background: 'rgba(128,128,128,0.18)',
              overflow: 'hidden'
            }}
          >
            <div style={{
              height: '100%',
              width: (sensor.completeness ?? 0) + '%',
              background: color(sensor.completeness ?? 0),
              borderRadius: 8
            }} />
          </div>

          <small>
            Valid: {sensor.valid} |
            Missing: {sensor.missing} |
            Invalid: {sensor.invalid}
          </small>
        </div>
      ))}

      <div style={{
        display: 'grid',
        gridTemplateColumns:
          'repeat(auto-fit, minmax(150px, 1fr))',
        gap: 12,
        marginBottom: 16
      }}>
        {[
          ['Total readings', quality.total],
          ['Complete readings', quality.completeReadings],
          ['Incomplete readings', quality.incompleteReadings],
          ['Missing values', quality.missingValues],
          ['Invalid values', quality.invalidValues]
        ].map(([label, count]) => (
          <div className="stat" key={String(label)}>
            <span>{label}</span>
            <strong>{count}</strong>
          </div>
        ))}
      </div>

      <div className="callout">
        <strong>Latest sampled measurement</strong>
        <p>
          {quality.latestTimestamp === null
            ? 'Unavailable'
            : new Date(
                quality.latestTimestamp
              ).toLocaleString()}
        </p>

        {quality.incompleteReadings > 0 ? (
          <p>Some sampled readings contain missing or invalid sensor values.</p>
        ) : (
          <p>All sampled readings contain three valid numeric sensor values.</p>
        )}
      </div>
    </>}

    <small>
      Based on sampled readings only.
      Sensor accuracy and calibration
      are not verified.
    </small>
    </div>
  </Panel>
}