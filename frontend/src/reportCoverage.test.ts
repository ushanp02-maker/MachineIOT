import { describe, expect, it } from 'vitest'
import { summarizeCoverage } from './reportCoverage'

describe('Report data coverage', () => {
  it('handles an empty report', () => {
    const result = summarizeCoverage([])

    expect(result.totalMachines).toBe(0)
    expect(result.totalReadings).toBe(0)
    expect(result.firstReading).toBeNull()
    expect(result.lastReading).toBeNull()
  })

  it('counts machines with and without data', () => {
    const result = summarizeCoverage([
      { readings: 100 },
      { readings: 50 },
      { readings: 0 }
    ])

    expect(result.totalMachines).toBe(3)
    expect(result.machinesWithData).toBe(2)
    expect(result.machinesWithoutData).toBe(1)
    expect(result.totalReadings).toBe(150)
  })

  it('counts device and simulation readings', () => {
    const result = summarizeCoverage([
      {
        readings: 100,
        synthetic_readings: 60,
        device_readings: 40
      },
      {
        readings: 50,
        synthetic_readings: 20,
        device_readings: 30
      }
    ])

    expect(result.totalReadings).toBe(150)
    expect(result.syntheticReadings).toBe(80)
    expect(result.deviceReadings).toBe(70)
  })

  it('finds the earliest and latest reading', () => {
    const result = summarizeCoverage([
      {
        readings: 10,
        first_reading: '2026-12-07T10:00:00Z',
        last_reading: '2026-12-07T12:00:00Z'
      },
      {
        readings: 20,
        first_reading: '2026-12-07T08:00:00Z',
        last_reading: '2026-12-07T14:00:00Z'
      }
    ])

    expect(result.firstReading).toBe('2026-12-07T08:00:00.000Z')
    expect(result.lastReading).toBe('2026-12-07T14:00:00.000Z')
  })

  it('handles invalid reading values', () => {
    const result = summarizeCoverage([
      { readings: -10 },
      { readings: 'invalid' },
      { readings: null }
    ])

    expect(result.totalReadings).toBe(0)
    expect(result.machinesWithData).toBe(0)
    expect(result.machinesWithoutData).toBe(3)
  })

  it('handles invalid timestamps', () => {
    const result = summarizeCoverage([
      {
        readings: 10,
        first_reading: 'invalid',
        last_reading: null
      }
    ])

    expect(result.totalReadings).toBe(10)
    expect(result.firstReading).toBeNull()
    expect(result.lastReading).toBeNull()
  })

  it('supports numeric strings and UTC timestamps', () => {
    const result = summarizeCoverage([
      {
        readings: '25',
        first_reading: '2026-12-07 08:00:00',
        last_reading: '2026-12-07 09:00:00'
      }
    ])

    expect(result.totalReadings).toBe(25)
    expect(result.firstReading).toBe('2026-12-07T08:00:00.000Z')
    expect(result.lastReading).toBe('2026-12-07T09:00:00.000Z')
  })
})