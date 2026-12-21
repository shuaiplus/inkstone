import type { CellValue, SheetData } from 'read-excel-file/browser'
import { t } from '../i18n'
import { buildConvertedNotes, type DocumentConversionResult } from './shared'

export async function convertSpreadsheetFile(file: File): Promise<DocumentConversionResult> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.csv')) {
    const rows = parseCsv(await file.text())
    const body = formatSheetTable(rows) || t('import.empty_sheet')
    const built = buildConvertedNotes(file.name, body)
    return { notes: built.notes, warnings: built.warnings }
  }

  const { default: readXlsxFile } = await import('read-excel-file/browser')
  const sheets = await readXlsxFile(await file.arrayBuffer(), { worker: false })
  const warnings: string[] = []

  if (!sheets.length) {
    warnings.push(t('import.empty_document'))
    const built = buildConvertedNotes(file.name, t('import.empty_document'))
    return { notes: built.notes, warnings: [...warnings, ...built.warnings] }
  }

  const sections = sheets.map((sheet) => {
    const heading = `## ${escapeHeading(sheet.sheet)}`
    const table = formatSheetTable(sheet.data) || t('import.empty_sheet')
    return `${heading}\n\n${table}`
  })

  const built = buildConvertedNotes(file.name, sections.join('\n\n'))
  return { notes: built.notes, warnings: [...warnings, ...built.warnings] }
}

export function parseCsv(text: string): string[][] {
  const input = text.startsWith('\uFEFF') ? text.slice(1) : text
  if (!input.trim()) return []

  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  for (let index = 0; index < input.length; index++) {
    const char = input[index]!
    if (inQuotes) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          cell += '"'
          index++
        } else {
          inQuotes = false
        }
      } else {
        cell += char
      }
      continue
    }

    if (char === '"') {
      inQuotes = true
    } else if (char === ',') {
      row.push(cell)
      cell = ''
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && input[index + 1] === '\n') index++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else {
      cell += char
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }

  return rows
}

export function formatSheetTable(data: readonly (readonly (CellValue | null | undefined)[])[]): string {
  const normalizedRows = data.map((row) => row.map(formatCell))
  let lastNonEmptyRow = normalizedRows.length - 1
  while (lastNonEmptyRow >= 0 && normalizedRows[lastNonEmptyRow]!.every((cell) => cell === '')) {
    lastNonEmptyRow--
  }
  if (lastNonEmptyRow < 0) return ''

  const trimmedRows = normalizedRows.slice(0, lastNonEmptyRow + 1)
  let columnCount = 0
  for (const row of trimmedRows) {
    let lastCol = row.length - 1
    while (lastCol >= 0 && row[lastCol] === '') lastCol--
    columnCount = Math.max(columnCount, lastCol + 1)
  }
  if (columnCount === 0) return ''

  const padRow = (row: string[]) => Array.from({ length: columnCount }, (_, index) => row[index] ?? '')
  const header = padRow(trimmedRows[0]!)
  const lines = [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...trimmedRows.slice(1).map((row) => `| ${padRow(row).join(' | ')} |`),
  ]
  return lines.join('\n')
}

export function formatCell(value: CellValue | null | undefined): string {
  if (value === null || value === undefined) return ''
  let text: string
  if (value instanceof Date) {
    text = Number.isNaN(value.getTime()) ? '' : formatSpreadsheetDate(value)
  } else if (typeof value === 'boolean') {
    text = value ? 'true' : 'false'
  } else {
    text = String(value)
  }
  return text
    .trim()
    .replace(/\r\n?|\n/g, '<br>')
    .replace(/\|/g, '\\|')
}

function formatSpreadsheetDate(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0')
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  const hours = date.getUTCHours()
  const minutes = date.getUTCMinutes()
  const seconds = date.getUTCSeconds()
  if (hours === 0 && minutes === 0 && seconds === 0) {
    return `${year}-${month}-${day}`
  }
  return `${year}-${month}-${day} ${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

function escapeHeading(name: string): string {
  return name.replace(/[\r\n]+/g, ' ').trim() || 'Sheet'
}

export type { SheetData }
