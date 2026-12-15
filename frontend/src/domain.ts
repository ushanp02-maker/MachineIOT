export type RecordRow = Record<string, unknown>
export type Membership = { id: string; name: string; role: 'ADMIN' | 'TECHNICIAN' | 'VIEWER' }
export type Profile = { uid: string; email: string; memberships: Membership[]; platformAdmin: boolean }
export type Machine = {
  id: string; name: string; type: string; details: RecordRow; device_id?: string
  device_active?: boolean; last_seen?: string; last_measurement?: string; assigned_at?: string; synthetic?: boolean
}
export const ACOUSTIC_PROFILE = "inmp441-stereo-24-v1"

export type Reading = {
  eventId: string; machineId: string; deviceId: string; measuredAt: string; synthetic: boolean
  status?: { acousticProfile?: string }
  temperature?: { temperatureC?: number }; vibration?: { vibrationRms?: number }; sound?: { soundRms?: number }
}
export type FaultRisk = {
  risk: string; window?: { fromMinutes: number; toMinutes: number } | null; contributors?: string[]
  scenarioCoverage?: number; reason?: string
}
export type HistoricalStatistics = {
  historical: { demonstration: boolean; retainedSamples: number; minimumSamples: number; excludedOutliers: number }
  learningStart: string; learningEnd: string; selectionCutoff: string
}
export function archiveRange(fields: Record<string, string>) {
  return new URLSearchParams({ from: new Date(fields.from).toISOString(), to: new Date(fields.to).toISOString() })
}
export type BaselineProfile = { median: number; lower?: number; p05: number; upper: number; count: number }
export type BaselineSummary = {
  state: string; mode?: string; completedAt?: string
  statistics?: { baselineVersion?: string; acousticProfile?: string; profiles: Record<string, BaselineProfile> }
}
export type Prediction = { id: string; machine_id: string; name: string; created_at: string; result: {
  condition: string; healthScore: number | null; suspected: string[]; actions: string[]
  dataSource: string; modelVersion: string; evidence: RecordRow; faultRisk?: FaultRisk; scoreExplanation?: string; acousticProfile?: string
}}
export const metrics = [
  { id: 'temperature', title: 'Temperature', field: 'temperatureC', unit: '°C', color: '#EF4444' },
  { id: 'vibration', title: 'Vibration', field: 'vibrationRms', unit: 'm/s² RMS', color: '#3B82F6' },
  { id: 'sound', title: 'Acoustic', field: 'soundRms', unit: 'relative RMS', color: '#A855F7' },
] as const

export function value(reading: Reading, metric: typeof metrics[number]) {
  if (metric.id === 'temperature') return reading.temperature?.temperatureC
  if (metric.id === 'vibration') return reading.vibration?.vibrationRms
  return usesCurrentAcoustics(reading) ? reading.sound?.soundRms : undefined
}

export function usesCurrentAcoustics(reading: Reading) {
  return reading.synthetic || reading.status?.acousticProfile === ACOUSTIC_PROFILE
}

function asUtc(input: string) {
  return new Date(input.includes('T') && !/Z$|[+-]\d\d:\d\d$/.test(input) ? input + 'Z' : input)
}

export function clock(input: string) {
  const time = asUtc(input)
  return Number.isNaN(time.getTime()) ? input : time.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function machineStatus(machine: Machine, reading?: Reading, prediction?: Prediction, now = Date.now()) {
  if (!machine.device_id) return 'Unassigned'
  if (machine.device_active === false) return 'Disabled'
  const mounted = machine.assigned_at ? asUtc(machine.assigned_at).getTime() : 0
  const validReading = reading?.deviceId === machine.device_id && asUtc(reading.measuredAt).getTime() >= mounted ? reading : undefined
  const lastSeen = machine.last_seen || validReading?.measuredAt
  if (!lastSeen) return 'Awaiting connection'
  const staleAfter = Number(import.meta.env.VITE_STALE_SECONDS || 30) * 1000
  if (now - asUtc(lastSeen).getTime() > staleAfter) return 'Offline'
  const measurement = validReading?.measuredAt || machine.last_measurement
  if (!measurement || now - asUtc(measurement).getTime() > staleAfter) return 'Stale data'
  if (validReading && metrics.every(metric => value(validReading, metric) === undefined)) return 'Insufficient data'
  if (prediction && (asUtc(prediction.created_at).getTime() < mounted ||
      prediction.result.dataSource !== (machine.synthetic ? 'synthetic' : 'device'))) return 'Uncalibrated'
  return prediction?.result.condition || 'Uncalibrated'
}
