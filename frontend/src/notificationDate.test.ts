import { describe, expect, it } from 'vitest'
import { matchesNotificationDate } from './notificationDate'

describe('notification date filtering', () => {
  it('includes notifications on the selected day', () => {
    expect(matchesNotificationDate(
      '2026-12-14T23:59:59Z', '2026-12-14', '2026-12-14'
    )).toBe(true)
  })

  it('includes notifications within the date range', () => {
    expect(matchesNotificationDate(
      '2026-12-14T10:00:00Z', '2026-12-13', '2026-12-15'
    )).toBe(true)
  })

  it('excludes notifications outside the range', () => {
    expect(matchesNotificationDate(
      '2026-12-12T10:00:00Z', '2026-12-13', '2026-12-15'
    )).toBe(false)
  })

  it('converts timezone offsets to UTC', () => {
    expect(matchesNotificationDate(
      '2026-12-15T01:00:00+05:30', '2026-12-14', '2026-12-14'
    )).toBe(true)
  })

  it('excludes invalid timestamps when filtering', () => {
    expect(matchesNotificationDate(
      'invalid', '2026-12-14', '2026-12-14'
    )).toBe(false)
  })

  it('includes all notifications without date filters', () => {
    expect(matchesNotificationDate(null, '', '')).toBe(true)
  })

  it('supports a start date without an end date', () => {
    expect(matchesNotificationDate(
      '2026-12-15T10:00:00Z', '2026-12-14', ''
    )).toBe(true)
  })

  it('supports an end date without a start date', () => {
    expect(matchesNotificationDate(
      '2026-12-15T10:00:00Z', '', '2026-12-14'
    )).toBe(false)
  })
})
