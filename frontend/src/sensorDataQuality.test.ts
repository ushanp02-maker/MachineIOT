import { describe, expect, it } from 'vitest'
import { getSensorDataQuality } from './sensorDataQuality'
import { ACOUSTIC_PROFILE, type Reading } from './domain'

function reading(
  id: string,
  overrides: Partial<Reading> = {}
): Reading {
  return {
    eventId: id,
    machineId: 'machine-1',
    deviceId: 'device-1',
    measuredAt: '2026-12-15T10:00:00Z',
    synthetic: false,
    status: { acousticProfile: ACOUSTIC_PROFILE },
    temperature: { temperatureC: 35 },
    vibration: { vibrationRms: 2 },
    sound: { soundRms: 0.5 },
    ...overrides
  }
}

function quality(rows: Reading[]) {
  return getSensorDataQuality(rows, 'machine-1', false)
}

describe('Sensor data quality', () => {
  it('calculates complete sensor readings', () => {
    const result = quality([
      reading('a'),
      reading('b')
    ])

    expect(result.total).toBe(2)
    expect(result.validValues).toBe(6)
    expect(result.completeReadings).toBe(2)
    expect(result.overallCompleteness).toBe(100)
  })

  it('detects missing sensor values', () => {
    const result = quality([
      reading('a', { sound: undefined })
    ])

    expect(result.missingValues).toBe(1)
    expect(result.incompleteReadings).toBe(1)
    expect(result.overallCompleteness)
      .toBeCloseTo(66.67, 2)
  })

  it('detects invalid numeric values', () => {
    const result = quality([
      reading('a', {
        temperature: { temperatureC: NaN },
        vibration: { vibrationRms: Infinity }
      })
    ])

    expect(result.invalidValues).toBe(2)
    expect(result.validValues).toBe(1)
  })

  it('handles empty readings', () => {
    const result = quality([])

    expect(result.total).toBe(0)
    expect(result.overallCompleteness).toBeNull()
    expect(result.latestTimestamp).toBeNull()
  })

  it('excludes other machines', () => {
    const result = quality([
      reading('a'),
      reading('b', { machineId: 'machine-2' })
    ])

    expect(result.total).toBe(1)
  })

  it('excludes simulation readings', () => {
    const result = quality([
      reading('a'),
      reading('b', { synthetic: true })
    ])

    expect(result.total).toBe(1)
  })

  it('supports simulation-only readings', () => {
    const result = getSensorDataQuality([
      reading('a'),
      reading('b', { synthetic: true })
    ], 'machine-1', true)

    expect(result.total).toBe(1)
    expect(result.overallCompleteness).toBe(100)
  })

  it('removes duplicate events', () => {
    const result = quality([
      reading('a'),
      reading('a')
    ])

    expect(result.total).toBe(1)
  })

  it('calculates individual sensor completeness', () => {
    const result = quality([
      reading('a'),
      reading('b', { sound: undefined })
    ])

    expect(result.sensors[0].completeness).toBe(100)
    expect(result.sensors[1].completeness).toBe(100)
    expect(result.sensors[2].completeness).toBe(50)
  })

  it('treats legacy physical audio as unavailable', () => {
    const result = quality([reading('legacy', { status: undefined }), reading('corrected')])
    expect(result.sensors[2].completeness).toBe(50)
    expect(result.validValues).toBe(5)
  })

  it('accepts zero as a valid numeric value', () => {
    const result = quality([
      reading('a', {
        vibration: { vibrationRms: 0 },
        sound: { soundRms: 0 }
      })
    ])

    expect(result.overallCompleteness).toBe(100)
  })

  it('finds the latest measurement timestamp', () => {
    const result = quality([
      reading('a', {
        measuredAt: '2026-12-15T11:00:00Z'
      }),
      reading('b', {
        measuredAt: '2026-12-15T09:00:00Z'
      })
    ])

    expect(result.latestTimestamp).toBe(
      Date.parse('2026-12-15T11:00:00Z')
    )
  })

  it('ignores invalid measurement timestamps', () => {
    const result = quality([
      reading('a', { measuredAt: 'invalid-date' })
    ])

    expect(result.latestTimestamp).toBeNull()
  })
})