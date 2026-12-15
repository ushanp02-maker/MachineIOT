import { summarizeCoverage, type CoverageRow } from './reportCoverage'

type Props = {
  rows: CoverageRow[]
  from: string
  to: string
}

export function ReportCoverage({ rows, from, to }: Props) {
  const coverage = summarizeCoverage(rows)

  const percentage = coverage.totalMachines > 0
    ? Math.round(
        coverage.machinesWithData / coverage.totalMachines * 100
      )
    : 0

  const metrics = [
    ['Total readings', coverage.totalReadings.toLocaleString()],
    ['Machines with data', `${coverage.machinesWithData} / ${coverage.totalMachines}`],
    ['Device readings', coverage.deviceReadings.toLocaleString()],
    ['Simulation readings', coverage.syntheticReadings.toLocaleString()]
  ]

  const formatDate = (value: string | null) =>
    value ? value.slice(0, 19).replace('T', ' ') + ' UTC' : 'Not available'

  return (
    <section style={{ padding: 16, display: 'grid', gap: 16 }}>
      <div>
        <h3 style={{ margin: 0 }}>Report Data Coverage</h3>
        <p style={{ fontSize: 13, color: '#64748b' }}>
          {from} to {to} (UTC)
        </p>
      </div>

      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
        gap: 12
      }}>
        {metrics.map(([label, value]) => (
          <div key={label} style={{
            border: '1px solid #e2e8f0',
            borderRadius: 10,
            padding: 16
          }}>
            <div style={{ fontSize: 13, color: '#64748b' }}>
              {label}
            </div>
            <strong style={{ fontSize: 24 }}>{value}</strong>
          </div>
        ))}
      </div>

      <div>
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          marginBottom: 8
        }}>
          <strong>Machine data availability</strong>
          <span>{coverage.totalMachines ? `${percentage}%` : 'N/A'}</span>
        </div>

        <progress
          aria-label="Machine data availability"
          value={percentage}
          max={100}
          style={{ width: '100%', height: 12, accentColor: '#16a34a' }}
        />

        <p style={{ fontSize: 13, color: '#64748b' }}>
          {coverage.machinesWithoutData} machine(s) without recorded data
        </p>
      </div>

      <div style={{
        border: '1px solid #e2e8f0',
        borderRadius: 10,
        padding: 16
      }}>
        <p>First reading: <strong>{formatDate(coverage.firstReading)}</strong></p>
        <p>Last reading: <strong>{formatDate(coverage.lastReading)}</strong></p>
      </div>

      {coverage.totalReadings === 0 && (
        <p style={{ color: '#b45309' }}>
          No telemetry samples recorded for the selected period.
        </p>
      )}

      <p style={{ fontSize: 12, color: '#64748b' }}>
        Machine availability measures machines with recorded samples.
        It does not guarantee continuous monitoring throughout the period.
      </p>
    </section>
  )
}