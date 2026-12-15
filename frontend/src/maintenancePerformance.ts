import { getMaintenanceCountdown } from './maintenanceCountdown'

type Task = Record<string, unknown>

export function getMaintenancePerformance(
  rows: Task[],
  today = new Date().toISOString().slice(0, 10)
) {
  const total = rows.length
  const completed = rows.filter(row =>
    row.status === 'COMPLETED'
  ).length

  const open = rows.filter(row =>
    row.status === 'OPEN'
  ).length

  const inProgress = rows.filter(row =>
    row.status === 'IN_PROGRESS'
  ).length

  const pending = open + inProgress

  const overdue = rows.filter(row =>
    (row.status === 'OPEN' || row.status === 'IN_PROGRESS') &&
    getMaintenanceCountdown(
      row.due_date, row.status, today
    ).state === 'overdue'
  ).length

  return {
    total,
    completed,
    open,
    inProgress,
    pending,
    overdue,
    other: total - completed - pending,
    completionRate: total ? completed / total * 100 : null
  }
}
