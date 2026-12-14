import { getMaintenanceCountdown } from './maintenanceCountdown'

type Props = {
  rows: Record<string, unknown>[]
}

export function MaintenanceCountdownPanel({ rows }: Props) {
  const today = new Date().toISOString().slice(0, 10)

  const tasks = rows
    .filter(row =>
      row.status === 'OPEN' || row.status === 'IN_PROGRESS'
    )
    .map(row => ({
      row,
      countdown: getMaintenanceCountdown(
        row.due_date,
        row.status,
        today
      )
    }))
    .sort((a, b) =>
      (a.countdown.days ?? Infinity) -
      (b.countdown.days ?? Infinity)
    )

  const colors: Record<string, string> = {
    overdue: '#dc2626',
    today: '#d97706',
    soon: '#d97706',
    scheduled: '#16a34a',
    unscheduled: '#64748b'
  }

  return (
    <section style={{ marginBottom: 16 }}>
      <h3>Maintenance Countdown</h3>

      <p style={{ fontSize: 13, color: '#64748b' }}>
        Pending maintenance tasks - UTC calendar dates
      </p>

      {tasks.length === 0 ? (
        <p>No pending maintenance tasks.</p>
      ) : (
        <div style={{
          display: 'grid',
          gridTemplateColumns:
            'repeat(auto-fit, minmax(min(100%, 240px), 1fr))',
          gap: 12
        }}>
          {tasks.map(({ row, countdown }, index) => (
            <div
              key={String(row.id ?? index)}
              style={{
                background: '#ffffff',
                border: '1px solid #dce5f0',
                borderLeft: `4px solid ${colors[countdown.state]}`,
                borderRadius: 10,
                padding: 16
              }}
            >
              <strong>{String(row.machine_name ?? 'Machine')}</strong>

              <p style={{ fontSize: 14 }}>
                {String(row.title ?? 'Maintenance task')}
              </p>

              <strong style={{
                fontSize: 20,
                color: colors[countdown.state]
              }}>
                {countdown.label}
              </strong>

              <p style={{ fontSize: 13, color: '#64748b' }}>
                Due date: {String(row.due_date || 'Not scheduled')}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}