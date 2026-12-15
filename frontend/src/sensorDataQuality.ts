import { metrics, value, type Reading } from './domain'

export function getSensorDataQuality(
  readings: Reading[],
  machineId: string,
  synthetic: boolean
) {
  const unique = new Map<string, Reading>()

  for (const reading of readings) {
    if (
      reading.machineId === machineId &&
      reading.synthetic === synthetic
    ) {
      unique.set(reading.eventId, reading)
    }
  }

  const rows = [...unique.values()]
  const total = rows.length

  const isValid = (input: unknown) =>
    typeof input === 'number' && Number.isFinite(input)

  const sensors = metrics.map(metric => {
    let valid = 0
    let missing = 0
    let invalid = 0

    for (const reading of rows) {
      const measured = value(reading, metric)

      if (measured == null) {
        missing++
      } else if (!isValid(measured)) {
        invalid++
      } else {
        valid++
      }
    }

    return {
      id: metric.id,
      title: metric.title,
      valid,
      missing,
      invalid,
      completeness: total ? valid / total * 100 : null
    }
  })

  const validValues = sensors.reduce(
    (sum, sensor) => sum + sensor.valid, 0
  )

  const missingValues = sensors.reduce(
    (sum, sensor) => sum + sensor.missing, 0
  )

  const invalidValues = sensors.reduce(
    (sum, sensor) => sum + sensor.invalid, 0
  )

  const completeReadings = rows.filter(reading =>
    metrics.every(metric => isValid(value(reading, metric)))
  ).length

  const timestamps = rows
    .map(reading => Date.parse(reading.measuredAt))
    .filter(timestamp => Number.isFinite(timestamp))

  return {
    total,
    sensors,
    validValues,
    missingValues,
    invalidValues,
    completeReadings,
    incompleteReadings: total - completeReadings,
    overallCompleteness: total
      ? validValues / (total * metrics.length) * 100
      : null,
    latestTimestamp: timestamps.length
      ? Math.max(...timestamps)
      : null
  }
}