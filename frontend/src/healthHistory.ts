import type { Prediction } from './domain'

export function getHealthHistory(
  predictions: Prediction[],
  machineId: string,
  source: 'device' | 'synthetic',
  days: number,
  now = Date.now()
) {
  const from = now - days * 86400000

  const points = predictions.flatMap(prediction => {
    if (prediction.machine_id !== machineId) return []
    if (prediction.result.dataSource !== source) return []

    const score = prediction.result.healthScore

    if (
      typeof score !== 'number' ||
      !Number.isFinite(score) ||
      score < 0 ||
      score > 100
    ) return []

    const raw = prediction.created_at.trim().replace(' ', 'T')
    const timestamp = Date.parse(
      /Z$|[+-]\d{2}:\d{2}$/.test(raw) ? raw : raw + 'Z'
    )

    if (
      !Number.isFinite(timestamp) ||
      timestamp < from ||
      timestamp > now
    ) return []

    return [{
      id: prediction.id,
      timestamp,
      score,
      modelVersion: prediction.result.modelVersion
    }]
  }).sort((a, b) =>
    a.timestamp - b.timestamp || a.id.localeCompare(b.id)
  )

  if (!points.length) {
    return {
      points,
      latest: null,
      highest: null,
      lowest: null,
      average: null,
      change: null,
      trend: 'Unavailable'
    }
  }

  const scores = points.map(point => point.score)
  const latest = scores[scores.length - 1]

  const comparable =
    points.length > 1 &&
    points.every(point =>
      point.modelVersion === points[0].modelVersion
    )

  const change = comparable ? latest - scores[0] : null

  return {
    points,
    latest,
    highest: Math.max(...scores),
    lowest: Math.min(...scores),
    average: scores.reduce((sum, score) => sum + score, 0) / scores.length,
    change,
    trend: change === null ? 'Unavailable'
      : change > 0 ? 'Improving'
      : change < 0 ? 'Declining'
      : 'Stable'
  }
}