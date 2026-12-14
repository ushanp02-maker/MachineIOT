export function matchesNotificationDate(
  createdAt: unknown,
  fromDate: string,
  toDate: string
): boolean {
  const rawDate = String(createdAt ?? '')
  const normalizedDate = rawDate.replace(' ', 'T')
  const timestamp = Date.parse(
    /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalizedDate)
      ? normalizedDate
      : normalizedDate + 'Z'
  )
  const date = Number.isFinite(timestamp)
    ? new Date(timestamp).toISOString().slice(0, 10)
    : ''

  const matchesDate = (!fromDate && !toDate) || (
    Boolean(date) &&
    (!fromDate || date >= fromDate) &&
    (!toDate || date <= toDate)
  )
  return matchesDate
}
