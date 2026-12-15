export type CoverageRow = {
  readings?: unknown
  synthetic_readings?: unknown
  device_readings?: unknown
  first_reading?: unknown
  last_reading?: unknown
}

function count(value: unknown): number {
  if (typeof value !== 'number' && typeof value !== 'string') return 0
  const number = Number(value)
  return Number.isSafeInteger(number) && number > 0 ? number : 0
}

function timestamp(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null

  const text = value.trim().replace(' ', 'T')
  const utc = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)
    ? text
    : text + 'Z'

  const result = Date.parse(utc)
  return Number.isFinite(result) ? result : null
}

export function summarizeCoverage(rows: CoverageRow[]) {
  let totalReadings = 0
  let syntheticReadings = 0
  let deviceReadings = 0
  let machinesWithData = 0
  let first: number | null = null
  let last: number | null = null

  for (const row of rows) {
    const readings = count(row.readings)
    if (readings === 0) continue

    totalReadings += readings
    syntheticReadings += count(row.synthetic_readings)
    deviceReadings += count(row.device_readings)
    machinesWithData++

    const start = timestamp(row.first_reading)
    const end = timestamp(row.last_reading)

    if (start !== null) {
      first = first === null ? start : Math.min(first, start)
    }

    if (end !== null) {
      last = last === null ? end : Math.max(last, end)
    }
  }

  return {
    totalMachines: rows.length,
    machinesWithData,
    machinesWithoutData: rows.length - machinesWithData,
    totalReadings,
    syntheticReadings,
    deviceReadings,
    firstReading: first === null ? null : new Date(first).toISOString(),
    lastReading: last === null ? null : new Date(last).toISOString()
  }
}