function parseDay(value: unknown): number | null {
  if (typeof value !== 'string') return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null

  const time = Date.parse(value + 'T00:00:00Z')

  if (!Number.isFinite(time)) return null
  if (new Date(time).toISOString().slice(0, 10) !== value) return null

  return time
}

export function getMaintenanceCountdown(
  dueDate: unknown,
  status: unknown,
  today = new Date().toISOString().slice(0, 10)
) {
  if (status === 'COMPLETED') {
    return {
      days: null,
      label: 'Completed',
      state: 'completed'
    }
  }

  const due = parseDay(dueDate)
  const current = parseDay(today)

  if (due === null || current === null) {
    return {
      days: null,
      label: 'Not scheduled',
      state: 'unscheduled'
    }
  }

  const days = Math.round((due - current) / 86400000)

  if (days < 0) {
    const overdue = Math.abs(days)
    return {
      days,
      label: `${overdue} ${overdue === 1 ? 'day' : 'days'} overdue`,
      state: 'overdue'
    }
  }

  if (days === 0) {
    return {
      days,
      label: 'Due today',
      state: 'today'
    }
  }

  return {
    days,
    label: `${days} ${days === 1 ? 'day' : 'days'} remaining`,
    state: days <= 3 ? 'soon' : 'scheduled'
  }
}