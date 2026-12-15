import { describe, expect, it } from 'vitest'
import { ACOUSTIC_PROFILE, machineStatus, metrics, value, type Machine, type Reading } from './domain'

describe('machine monitoring', () => {
  const machine: Machine = { id: 'm', name: 'Pump', type: 'Pump', details: {}, device_id: 'd' }
  const reading: Reading = { eventId: 'e', machineId: 'm', deviceId: 'd', synthetic: true, measuredAt: '2025-01-01T00:00:00Z', temperature: { temperatureC: 0 }, vibration: { vibrationRms: 1 } }
  it('distinguishes zero from an unavailable sensor', () => {
    expect(value(reading, metrics[0])).toBe(0)
    expect(value(reading, metrics[2])).toBeUndefined()
  })
  it('keeps legacy physical acoustics out of the corrected series', () => {
    const legacy: Reading = { ...reading, synthetic: false, sound: { soundRms: 2e-10 } }
    expect(value(legacy, metrics[2])).toBeUndefined()
    expect(value({ ...legacy, status: { acousticProfile: ACOUSTIC_PROFILE }, sound: { soundRms: .05 } }, metrics[2])).toBe(.05)
    expect(value({ ...legacy, synthetic: true }, metrics[2])).toBe(2e-10)
  })
  it('allows vibration-only commissioning', () => {
    const partial = { ...reading, temperature: undefined }
    expect(machineStatus(machine, partial, undefined, Date.parse('2025-01-01T00:00:03Z'))).toBe('Uncalibrated')
  })
  it('does not report stale telemetry as healthy', () => {
    expect(machineStatus(machine, reading, undefined, Date.parse('2025-01-01T00:01:00Z'))).toBe('Offline')
    expect(machineStatus(machine, reading, undefined, Date.parse('2025-01-01T00:00:03Z'))).toBe('Uncalibrated')
  })
})
