import { describe, expect, it } from 'vitest'
import { getFaultFrequency } from './faultFrequency'

const now = Date.parse('2026-12-15T12:00:00Z')

function event(
  id: string,
  condition: string,
  date = '2026-12-14T12:00:00Z',
) {
  return {
    id,
    condition_name: condition,
    created_at: date,
  }
}

describe('Fault frequency analysis', () => {
  it('counts all recorded fault conditions', () => {
    const result = getFaultFrequency([
      event('1', 'Critical'),
      event('2', 'Warning'),
      event('3', 'Warning'),
      event('4', 'Inspection recommended'),
    ], 14, now)

    expect(result.total).toBe(4)
    expect(result.critical).toBe(1)
    expect(result.warning).toBe(2)
    expect(result.inspection).toBe(1)
  })

  it('calculates condition percentages', () => {
    const result = getFaultFrequency([
      event('1', 'Critical'),
      event('2', 'Warning'),
      event('3', 'Warning'),
      event('4', 'Warning'),
    ], 14, now)

    expect(result.distribution[0].condition).toBe('Warning')
    expect(result.distribution[0].percentage).toBe(75)
    expect(result.distribution[1].percentage).toBe(25)
  })

  it('identifies the most frequent condition', () => {
    const result = getFaultFrequency([
      event('1', 'Critical'),
      event('2', 'Critical'),
      event('3', 'Warning'),
    ], 14, now)

    expect(result.mostFrequent).toHaveLength(1)
    expect(result.mostFrequent[0].condition).toBe('Critical')
  })

  it('handles tied conditions', () => {
    const result = getFaultFrequency([
      event('1', 'Critical'),
      event('2', 'Warning'),
    ], 14, now)

    expect(result.mostFrequent).toHaveLength(2)
  })

  it('handles empty fault history', () => {
    const result = getFaultFrequency([], 14, now)

    expect(result.total).toBe(0)
    expect(result.distribution).toEqual([])
    expect(result.mostFrequent).toEqual([])
  })

  it('filters events by selected period', () => {
    const rows = [
      event('1', 'Warning', '2026-12-05T12:00:00Z'),
      event('2', 'Critical', '2026-12-14T12:00:00Z'),
    ]

    expect(getFaultFrequency(rows, 7, now).total).toBe(1)
    expect(getFaultFrequency(rows, 14, now).total).toBe(2)
  })

  it('supports a 30 day analysis period', () => {
    const rows = [
      event('1', 'Warning', '2026-11-25T12:00:00Z'),
    ]

    expect(getFaultFrequency(rows, 14, now).total).toBe(0)
    expect(getFaultFrequency(rows, 30, now).total).toBe(1)
  })

  it('ignores duplicate event IDs', () => {
    const row = event('1', 'Critical')

    expect(getFaultFrequency([row, row], 14, now).total).toBe(1)
  })

  it('ignores invalid timestamps', () => {
    const result = getFaultFrequency([
      event('1', 'Warning', 'invalid-date'),
    ], 14, now)

    expect(result.total).toBe(0)
  })

  it('ignores future events', () => {
    const result = getFaultFrequency([
      event('1', 'Critical', '2026-12-16T12:00:00Z'),
    ], 14, now)

    expect(result.total).toBe(0)
  })

  it('handles missing condition names', () => {
    const result = getFaultFrequency([
      event('1', ''),
    ], 14, now)

    expect(result.distribution[0].condition).toBe('Unknown')
    expect(result.total).toBe(1)
  })

  it('ignores events without valid IDs', () => {
    const result = getFaultFrequency([
      event('', 'Critical'),
    ], 14, now)

    expect(result.total).toBe(0)
  })

  it('interprets timestamps without offsets as UTC', () => {
    const result = getFaultFrequency([
      event('1', 'Warning', '2026-12-08 12:00:00'),
    ], 7, now)

    expect(result.total).toBe(1)
  })

  it('supports timestamps with timezone offsets', () => {
    const result = getFaultFrequency([
      event('1', 'Warning', '2026-12-08T17:30:00+05:30'),
    ], 7, now)

    expect(result.total).toBe(1)
  })
})
