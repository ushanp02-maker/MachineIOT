import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import type { RecordRow } from './domain'

type ReportPeriod = {
  from: string
  to: string
  machine?: string
}

function numeric(value: unknown): number | null {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function fmt(value: unknown, digits = 0): string {
  const n = numeric(value)
  return n === null ? 'N/A' : n.toFixed(digits)
}

function time(value: unknown): string {
  if (!value) return 'N/A'

  const raw = String(value)
  const utc = /Z$|[+-]\d{2}:\d{2}$/.test(raw)
    ? raw : raw + 'Z'

  const date = new Date(utc)

  if (Number.isNaN(date.getTime())) return raw

  return date.toLocaleString('en-GB', {
    timeZone: 'UTC',
    hour12: false
  }) + ' UTC'
}

export function createReportPdf(
  company: string,
  rows: RecordRow[],
  period: ReportPeriod
) {
  const doc = new jsPDF()
  const sum = (key: string) =>
    rows.reduce((total, row) =>
      total + (numeric(row[key]) ?? 0), 0)

  const count = (condition: string) =>
    rows.filter(row =>
      row.condition_name === condition).length

  const totalSamples = sum('readings')
  const synthetic = sum('synthetic_readings')
  const device = sum('device_readings')

  const source = synthetic > 0 && device > 0
    ? 'Mixed: synthetic and device'
    : synthetic > 0
      ? 'Synthetic / simulation'
      : device > 0
        ? 'Physical device'
        : 'No sensor data'

  let y = 0

  function header(title: string) {
    doc.setFillColor(22, 78, 99)
    doc.rect(0, 0, 210, 24, 'F')
    doc.setTextColor(255, 255, 255)
    doc.setFontSize(23)
    doc.text('MachineIOT', 14, 11)
    doc.setFontSize(10)
    doc.text('Industrial Machine Monitoring System', 14, 18)

    y = 34
    heading(title)
  }

  function ensureSpace(height: number) {
    if (y + height > 268) {
      doc.addPage()
      y = 20
    }
  }

  function heading(title: string) {
    ensureSpace(9)
    doc.setFontSize(12)
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(22, 78, 99)

    const lines: string[] =
      doc.splitTextToSize(title, 182)

    ensureSpace(lines.length * 5 + 2)
    doc.text(lines, 14, y)
    y += lines.length * 5 + 2
  }

  function paragraph(value: string) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(10)
    doc.setTextColor(45, 55, 65)

    const lines: string[] =
      doc.splitTextToSize(value, 182)

    for (const line of lines) {
      ensureSpace(4)
      doc.text(line, 14, y)
      y += 4
    }

    y += 1
  }

  function table(
    headers: string[],
    body: string[][]
  ) {
    ensureSpace(18)

    autoTable(doc, {
      startY: y,
      head: [headers],
      body,
      theme: 'striped',
      headStyles: {
        fillColor: [22, 78, 99],
        textColor: [255, 255, 255]
      },
      styles: {
        fontSize: 9,
        cellPadding: 1.5,
        overflow: 'linebreak'
      },
      margin: {
        top: 18,
        bottom: 24,
        left: 14,
        right: 14
      },
      rowPageBreak: 'avoid',
      didParseCell: data => {
        if (data.section !== 'body') return

        const value = String(data.cell.raw)

        if (value === 'Healthy') {
          data.cell.styles.textColor = [22, 130, 65]
          data.cell.styles.fontStyle = 'bold'
        }

        if (value === 'Critical') {
          data.cell.styles.textColor = [190, 35, 35]
          data.cell.styles.fontStyle = 'bold'
        }

        if (
          value === 'Warning' ||
          value === 'Inspection recommended'
        ) {
          data.cell.styles.textColor = [180, 110, 10]
          data.cell.styles.fontStyle = 'bold'
        }
      },
      didDrawPage: data => {
        y = data.cursor?.y ?? 250
      }
    })

    y += 5
  }

  header('Machine Performance Report')

  paragraph('Company: ' + company)

  paragraph('Report scope: ' + (
    period.machine
      ? String(rows[0]?.name ?? 'Selected machine')
      : 'All machines'
  ))

  paragraph('Report period: ' +
    period.from + ' to ' + period.to + ' (UTC)')

  paragraph('Generated at: ' +
    time(new Date().toISOString()))

  paragraph('Data retrieved at: ' +
    time(rows[0]?.retrieved_at))

  paragraph('Data source: ' + source)

  heading('1. Executive Summary')

  table(['Metric', 'Result'], [
    ['Total machines', String(rows.length)],
    ['Machines with readings', String(
      rows.filter(row =>
        (numeric(row.readings) ?? 0) > 0).length
    )],
    ['Total sensor readings', String(totalSamples)],
    ['Synthetic readings', String(synthetic)],
    ['Physical device readings', String(device)],
    ['Healthy', String(count('Healthy'))],
    ['Critical', String(count('Critical'))],
    ['Warning', String(count('Warning'))],
    ['Inspection recommended',
      String(count('Inspection recommended'))],
    ['Other / unavailable analysis', String(
      rows.length -
      count('Healthy') -
      count('Critical') -
      count('Warning') -
      count('Inspection recommended')
    )],
    ['Recorded fault events', String(sum('fault_count'))]
  ])

  paragraph(
    'Conditions and health scores represent the latest ' +
    'recorded experimental AI analysis within the selected ' +
    'period, not necessarily the current machine condition.'
  )

  paragraph(
    'Fault event counts may include repeated AI detections ' +
    'and do not represent unique machine breakdowns.'
  )

  if (synthetic > 0) {
    paragraph(
      'This report contains simulated measurements. ' +
      'They do not establish actual equipment condition.'
    )
  }

  heading('2. Machine Overview')

  table(
    ['Machine', 'Samples', 'Health /100', 'Condition', 'Events'],
    rows.map(row => [
      String(row.name ?? 'Unknown'),
      fmt(row.readings),
      fmt(row.health_score),
      String(row.condition_name ?? 'No analysis available'),
      fmt(row.fault_count)
    ])
  )

  rows.forEach((row, index) => {
    doc.addPage()

    header(
      '3.' + (index + 1) + ' ' +
      String(row.name ?? 'Unknown machine')
    )

    paragraph('Machine type: ' +
      String(row.type ?? 'N/A'))

    paragraph('Total readings: ' + fmt(row.readings))

    paragraph(
      'Synthetic readings: ' +
      fmt(row.synthetic_readings) +
      ' | Device readings: ' +
      fmt(row.device_readings)
    )

    paragraph('First reading: ' +
      time(row.first_reading))

    paragraph('Last reading: ' +
      time(row.last_reading))

    heading('Sensor Statistics')

    table(
      ['Sensor', 'Minimum', 'Average', 'Maximum'],
      [
        [
          'Temperature (C)',
          fmt(row.min_temperature, 2),
          fmt(row.mean_temperature, 2),
          fmt(row.max_temperature, 2)
        ],
        [
          'Vibration (m/s2 RMS)',
          fmt(row.min_vibration, 3),
          fmt(row.mean_vibration, 3),
          fmt(row.max_vibration, 3)
        ],
        [
          'Sound RMS',
          fmt(row.min_sound, 3),
          fmt(row.mean_sound, 3),
          fmt(row.max_sound, 3)
        ]
      ]
    )

    heading('Recorded AI Condition')

    table(['Metric', 'Result'], [
      ['Condition', String(
        row.condition_name ?? 'No analysis available'
      )],
      ['Health score', numeric(row.health_score) === null
        ? 'N/A' : fmt(row.health_score) + ' / 100'],
      ['Analysis time', time(row.analysis_at)],
      ['Analysis source', String(
        row.analysis_source ?? 'N/A'
      )]
    ])

    heading('Fault Event Summary')

    table(['Event category', 'Count'], [
      ['Critical', fmt(row.critical_count)],
      ['Warning', fmt(row.warning_count)],
      ['Inspection recommended', fmt(row.inspection_count)],
      ['Total recorded events', fmt(row.fault_count)]
    ])

    heading('AI Maintenance Recommendations')

    const actions = Array.isArray(row.actions)
      ? row.actions.filter(
          action => typeof action === 'string'
        )
      : []

    if (actions.length === 0) {
      paragraph('No recommendations recorded.')
    } else {
      actions.forEach((action, i) => {
        paragraph((i + 1) + '. ' + String(action))
      })
    }

    paragraph(
      'Recommendations are experimental and require ' +
      'verification by qualified maintenance personnel.'
    )
  })

  doc.addPage()
  header('4. Key Findings')

  if (rows.length > 1) {
    const metrics = [
      ['mean_temperature', 'average temperature', 2],
      ['mean_vibration', 'average vibration', 3],
      ['mean_sound', 'average sound RMS', 3]
    ] as const

    for (const [field, label, digits] of metrics) {
      const available = rows.filter(
        row => numeric(row[field]) !== null
      )

      if (available.length === 0) {
        paragraph('No data available for ' + label + '.')
        continue
      }

      const highest = Math.max(
        ...available.map(row => numeric(row[field])!)
      )

      const names = available
        .filter(row => numeric(row[field]) === highest)
        .map(row => String(row.name))
        .join(', ')

      paragraph(
        'Highest ' + label + ': ' +
        names + ' (' + highest.toFixed(digits) + ').'
      )
    }

    paragraph(
      'Different machine types may have different normal ' +
      'operating ranges. Comparisons alone do not establish faults.'
    )
  }

  paragraph(
    'Machines with a recorded critical condition: ' +
    count('Critical') + '.'
  )

  paragraph(
    'Total recorded fault events: ' +
    sum('fault_count') + '.'
  )

  heading('5. Conclusion')

  paragraph(
    'This report summarizes available archived sensor ' +
    'measurements and recorded AI analysis for the selected ' +
    'machines and date range.'
  )

  paragraph(
    'Missing measurements are shown as N/A. ' +
    'The selected date range does not guarantee continuous ' +
    'sensor coverage. Review first and last reading times.'
  )

  paragraph(
    'Use machine-specific calibrated baselines, approved ' +
    'thresholds and qualified inspections when making ' +
    'maintenance decisions.'
  )

  const pageCount = doc.getNumberOfPages()

  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page)
    doc.setDrawColor(200, 210, 220)
    doc.line(14, 280, 196, 280)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.setTextColor(100, 100, 100)
    doc.text('Generated by MachineIOT', 14, 286)
    doc.text(
      `Page ${page} of ${pageCount}`,
      196, 286,
      { align: 'right' }
    )
  }

  return doc
}

export function downloadPdf(
  company: string,
  rows: RecordRow[],
  period: ReportPeriod
) {
  createReportPdf(company, rows, period).save(
    `machineiot-report-${period.from}-to-${period.to}.pdf`
  )
}
