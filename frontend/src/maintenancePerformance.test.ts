import { describe, expect, it } from 'vitest'
import { getMaintenancePerformance } from './maintenancePerformance'

describe('maintenance performance', () => {
  const today = '2026-12-15'

  it('calculates completion rate', () => {
    const result = getMaintenancePerformance([
      { status: 'COMPLETED' },
      { status: 'COMPLETED' },
      { status: 'OPEN' },
      { status: 'IN_PROGRESS' }
    ], today)

    expect(result.completionRate).toBe(50)
    expect(result.total).toBe(4)
  })

  it('counts pending tasks', () => {
    const result = getMaintenancePerformance([
      { status: 'OPEN' },
      { status: 'IN_PROGRESS' },
      { status: 'COMPLETED' }
    ], today)

    expect(result.pending).toBe(2)
  })

  it('counts overdue pending tasks', () => {
    const result = getMaintenancePerformance([
      { status: 'OPEN', due_date: '2026-12-14' },
      { status: 'IN_PROGRESS', due_date: '2026-12-13' }
    ], today)

    expect(result.overdue).toBe(2)
  })

  it('excludes completed tasks from overdue', () => {
    const result = getMaintenancePerformance([
      { status: 'COMPLETED', due_date: '2026-12-10' }
    ], today)

    expect(result.overdue).toBe(0)
    expect(result.completionRate).toBe(100)
  })

  it('does not count today or future tasks as overdue', () => {
    const result = getMaintenancePerformance([
      { status: 'OPEN', due_date: today },
      { status: 'OPEN', due_date: '2026-12-20' }
    ], today)

    expect(result.overdue).toBe(0)
  })

  it('handles missing and invalid dates', () => {
    const result = getMaintenancePerformance([
      { status: 'OPEN' },
      { status: 'OPEN', due_date: 'invalid' }
    ], today)

    expect(result.overdue).toBe(0)
  })

  it('handles empty task lists', () => {
    const result = getMaintenancePerformance([], today)

    expect(result.total).toBe(0)
    expect(result.completionRate).toBeNull()
  })

  it('handles unknown task statuses', () => {
    const result = getMaintenancePerformance([
      { status: 'UNKNOWN' }
    ], today)

    expect(result.other).toBe(1)
    expect(result.pending).toBe(0)
  })
})
