import { describe, expect, it } from 'vitest'
import { getHealthHistory } from './healthHistory'
import type { Prediction } from './domain'

const now = Date.parse('2026-12-15T12:00:00Z')

function prediction(
  id: string,
  score: number | null,
  daysAgo = 1,
  source = 'device',
  machineId = 'machine-1',
  modelVersion = 'v1'
): Prediction {
  return {
    id,
    machine_id: machineId,
    name: 'Motor 01',
    created_at: new Date(
      now - daysAgo * 86400000
    ).toISOString(),
    result: {
      condition: 'Normal',
      healthScore: score,
      suspected: [],
      actions: [],
      dataSource: source,
      modelVersion,
      evidence: {}
    }
  }
}

function history(rows: Prediction[], days = 7) {
  return getHealthHistory(
    rows, 'machine-1', 'device', days, now
  )
}

describe('Machine health history', () => {
  it('calculates health statistics', () => {
    const result = history([
      prediction('a', 90, 3),
      prediction('b', 80, 2),
      prediction('c', 70, 1)
    ])

    expect(result.latest).toBe(70)
    expect(result.highest).toBe(90)
    expect(result.lowest).toBe(70)
    expect(result.average).toBe(80)
    expect(result.change).toBe(-20)
    expect(result.trend).toBe('Declining')
  })

  it('detects improving scores', () => {
    expect(history([
      prediction('a', 60, 2),
      prediction('b', 90, 1)
    ]).trend).toBe('Improving')
  })

  it('detects stable scores', () => {
    expect(history([
      prediction('a', 80, 2),
      prediction('b', 80, 1)
    ]).trend).toBe('Stable')
  })

  it('handles empty history', () => {
    const result = history([])
    expect(result.points).toHaveLength(0)
    expect(result.latest).toBeNull()
    expect(result.trend).toBe('Unavailable')
  })

  it('filters the selected date range', () => {
    const rows = [
      prediction('a', 90, 20),
      prediction('b', 80, 10),
      prediction('c', 70, 3)
    ]

    expect(history(rows, 7).points).toHaveLength(1)
    expect(history(rows, 14).points).toHaveLength(2)
    expect(history(rows, 30).points).toHaveLength(3)
  })

  it('excludes simulation data', () => {
    expect(history([
      prediction('a', 90, 1, 'synthetic'),
      prediction('b', 80)
    ]).points).toHaveLength(1)
  })

  it('excludes other machines', () => {
    expect(history([
      prediction('a', 90, 1, 'device', 'machine-2'),
      prediction('b', 80)
    ]).points).toHaveLength(1)
  })

  it('rejects invalid health scores', () => {
    expect(history([
      prediction('a', null),
      prediction('b', -10),
      prediction('c', 110),
      prediction('d', NaN),
      prediction('e', 85)
    ]).points).toHaveLength(1)
  })

  it('sorts predictions chronologically', () => {
    const result = history([
      prediction('b', 70, 1),
      prediction('a', 90, 3)
    ])

    expect(result.points.map(p => p.score))
      .toEqual([90, 70])
  })

  it('avoids comparing different model versions', () => {
    const result = history([
      prediction('a', 90, 2, 'device', 'machine-1', 'v1'),
      prediction('b', 70, 1, 'device', 'machine-1', 'v2')
    ])

    expect(result.change).toBeNull()
    expect(result.trend).toBe('Unavailable')
  })

  it('does not calculate trend from one score', () => {
    expect(history([
      prediction('a', 80)
    ]).trend).toBe('Unavailable')
  })

  it('excludes future predictions', () => {
    expect(history([
      prediction('a', 80, -1)
    ]).points).toHaveLength(0)
  })

  it('rejects invalid timestamps', () => {
    const row = prediction('a', 80)
    row.created_at = 'invalid-date'
    expect(history([row]).points).toHaveLength(0)
  })
})