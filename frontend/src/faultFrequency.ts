import type { RecordRow } from './domain'

export function getFaultFrequency(
  rows: RecordRow[],
  days: number,
  now = Date.now(),
) {
  const from = now - days * 86400000
  const counts = new Map<string, number>()
  const seen = new Set<string>()
  let total = 0

  for (const row of rows) {
    if (typeof row.created_at !== 'string') continue

    const raw = row.created_at.trim().replace(' ', 'T')
    const timestamp = Date.parse(
      /Z$|[+-]\d{2}:\d{2}$/.test(raw) ? raw : raw + 'Z',
    )

    if (!Number.isFinite(timestamp)) continue
    if (timestamp < from || timestamp > now) continue

    if (typeof row.id !== 'string' || !row.id.trim()) continue
    if (seen.has(row.id)) continue
    seen.add(row.id)

    const condition =
      typeof row.condition_name === 'string' &&
      row.condition_name.trim()
        ? row.condition_name.trim()
        : 'Unknown'

    counts.set(condition, (counts.get(condition) || 0) + 1)
    total++
  }

  const distribution = Array.from(counts.entries())
    .map(([condition, count]) => ({
      condition,
      count,
      percentage: total ? (count / total) * 100 : 0,
    }))
    .sort((a, b) =>
      b.count - a.count ||
      a.condition.localeCompare(b.condition),
    )

  return {
    total,
    critical: counts.get('Critical') || 0,
    warning: counts.get('Warning') || 0,
    inspection: counts.get('Inspection recommended') || 0,
    distribution,
    mostFrequent: distribution.filter(
      item => item.count === distribution[0]?.count,
    ),
  }
}
