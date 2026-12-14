import { describe, expect, it } from 'vitest'
import { getMaintenanceCountdown } from './maintenanceCountdown'

describe('Maintenance countdown', () => {
  const today = '2026-12-15'

  it('shows remaining days for scheduled tasks', () => {
    expect(
      getMaintenanceCountdown('2026-12-20', 'OPEN', today)
    ).toEqual({
      days: 5,
      label: '5 days remaining',
      state: 'scheduled'
    })
  })

  it('identifies tasks due soon', () => {
    expect(
      getMaintenanceCountdown('2026-12-18', 'OPEN', today)
    ).toEqual({
      days: 3,
      label: '3 days remaining',
      state: 'soon'
    })
  })

  it('handles one remaining day', () => {
    expect(
      getMaintenanceCountdown('2026-12-16', 'OPEN', today)
    ).toEqual({
      days: 1,
      label: '1 day remaining',
      state: 'soon'
    })
  })

  it('identifies tasks due today', () => {
    expect(
      getMaintenanceCountdown('2026-12-15', 'OPEN', today)
    ).toEqual({
      days: 0,
      label: 'Due today',
      state: 'today'
    })
  })

  it('identifies overdue tasks', () => {
    expect(
      getMaintenanceCountdown('2026-12-12', 'IN_PROGRESS', today)
    ).toEqual({
      days: -3,
      label: '3 days overdue',
      state: 'overdue'
    })
  })

  it('handles one overdue day', () => {
    expect(
      getMaintenanceCountdown('2026-12-14', 'OPEN', today)
    ).toEqual({
      days: -1,
      label: '1 day overdue',
      state: 'overdue'
    })
  })

  it('handles completed tasks', () => {
    expect(
      getMaintenanceCountdown('2026-12-12', 'COMPLETED', today)
    ).toEqual({
      days: null,
      label: 'Completed',
      state: 'completed'
    })
  })

  it('handles missing due dates', () => {
    expect(
      getMaintenanceCountdown(null, 'OPEN', today)
    ).toEqual({
      days: null,
      label: 'Not scheduled',
      state: 'unscheduled'
    })
  })

  it('rejects invalid calendar dates', () => {
    expect(
      getMaintenanceCountdown('2026-02-30', 'OPEN', today).state
    ).toBe('unscheduled')
  })

  it('calculates across year boundaries', () => {
    expect(
      getMaintenanceCountdown('2027-01-01', 'OPEN', '2026-12-31').days
    ).toBe(1)
  })
})