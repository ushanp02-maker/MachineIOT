import { useState } from 'react'
import { CalendarDays } from 'lucide-react'

type Props = {
  label: string
  value: string
  min: string
  max: string
  onChange: (value: string) => void
}

export function ReportDatePicker({
  label, value, min, max, onChange
}: Props) {
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState(value.slice(0, 7))

  const months: string[] = []
  const cursor = new Date(min.slice(0, 7) + '-01T00:00:00Z')

  while (cursor.toISOString().slice(0, 7) <= max.slice(0, 7)) {
    months.push(cursor.toISOString().slice(0, 7))
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }

  const selectedMonth = months.includes(month)
    ? month
    : months[0]

  const first = new Date(selectedMonth + '-01T00:00:00Z')
  const offset = first.getUTCDay()

  const totalDays = new Date(Date.UTC(
    first.getUTCFullYear(),
    first.getUTCMonth() + 1,
    0
  )).getUTCDate()

  const formatMonth = (item: string) =>
    new Date(item + '-01T00:00:00Z').toLocaleDateString(
      'en-US',
      { month: 'short', year: 'numeric', timeZone: 'UTC' }
    )

  return <div className="field" style={{ position: 'relative' }}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) {
        setOpen(false)
      }
    }}
    onKeyDown={event => {
      if (event.key === 'Escape') setOpen(false)
    }}>

    <span>{label}</span>

    <button type="button"
      className="button secondary"
      aria-label={label + ': ' + value}
      aria-expanded={open}
      style={{ minWidth: 145, justifyContent: 'space-between' }}
      onClick={() => {
        setMonth(value.slice(0, 7))
        setOpen(!open)
      }}>
      {value}
      <CalendarDays size={16} />
    </button>

    {open && <div style={{
      position: 'absolute',
      top: '100%',
      left: 0,
      marginTop: 6,
      width: 285,
      padding: 12,
      background: 'white',
      border: '1px solid #dce5f0',
      borderRadius: 12,
      boxShadow: '0 8px 24px #20345520',
      zIndex: 50
    }}>

      <select
        aria-label="Report month"
        value={selectedMonth}
        onChange={event => setMonth(event.target.value)}
        style={{ width: '100%', marginBottom: 12 }}>
        {months.map(item =>
          <option key={item} value={item}>
            {formatMonth(item)}
          </option>
        )}
      </select>

      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
        gap: 4,
        textAlign: 'center'
      }}>

        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(day =>
          <span key={day} style={{
            padding: 5,
            color: '#64748b'
          }}>{day}</span>
        )}

        {Array.from({ length: offset }, (_, index) =>
          <span key={'empty-' + index} />
        )}

        {Array.from({ length: totalDays }, (_, index) => {
          const day = index + 1
          const date = selectedMonth + '-' +
            String(day).padStart(2, '0')

          return <button
            type="button"
            key={date}
            aria-label={date}
            aria-pressed={value === date}
            disabled={date < min || date > max}
            className={
              value === date
                ? 'button primary small'
                : 'button secondary small'
            }
            style={{ padding: 0, minHeight: 32 }}
            onClick={() => {
              onChange(date)
              setOpen(false)
            }}>
            {day}
          </button>
        })}
      </div>

      <p style={{
        fontSize: 11,
        color: '#64748b',
        margin: '12px 0 0'
      }}>
        Available report dates only
      </p>
    </div>}
  </div>
}
