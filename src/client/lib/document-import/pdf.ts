import type { TextItem } from 'pdfjs-dist/types/src/display/api'
import { LIMITS } from '@shared/constants'
import { t } from '../i18n'
import { markdownLink } from '../markdown/html-to-markdown'
import { buildConvertedNotes, type DocumentAttachmentDraft, type DocumentConversionResult } from './shared'

const ASSET_SCHEME = 'inkstone-doc-asset://'
const MIN_TEXT_CHARS = 20

interface PositionedRun {
  text: string
  x: number
  y: number
  width: number
  fontSize: number
  hasEOL: boolean
}

interface VisualLine {
  text: string
  y: number
  fontSize: number
}

export async function convertPdfFile(file: File): Promise<DocumentConversionResult> {
  const arrayBuffer = await file.arrayBuffer()
  const bytes = new Uint8Array(arrayBuffer)
  const [pdfjs, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default

  const task = pdfjs.getDocument({
    data: bytes.slice(),
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
  })

  let pdf: Awaited<typeof task.promise> | null = null
  try {
    pdf = await task.promise
  } catch (error) {
    if (error && typeof error === 'object' && 'name' in error && error.name === 'PasswordException') {
      throw new Error(t('import.pdf_password_protected'))
    }
    throw error
  }

  const pagesLines: VisualLine[][] = []
  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      const runs = content.items
        .filter((item): item is TextItem => 'str' in item && item.str.length > 0)
        .map((item) => {
          const transform = item.transform as number[]
          const rawHeight = item.height > 0 ? item.height : Math.hypot(transform[0] ?? 0, transform[1] ?? 0)
          return {
            text: item.str,
            x: transform[4] ?? 0,
            y: transform[5] ?? 0,
            width: Math.max(0, item.width),
            fontSize: rawHeight > 0 ? rawHeight : 12,
            hasEOL: item.hasEOL,
          }
        })
      pagesLines.push(groupRunsIntoLines(runs))
    }
  } finally {
    await pdf.destroy()
  }

  const nonWhitespaceChars = pagesLines
    .flat()
    .reduce((sum, line) => sum + line.text.replace(/\s+/g, '').length, 0)

  if (nonWhitespaceChars < MIN_TEXT_CHARS) {
    return buildScannedPdfFallback(file, arrayBuffer)
  }

  const bodySize = medianFontSize(pagesLines.flat())
  const multiPage = pagesLines.length > 1
  const sections: string[] = []

  pagesLines.forEach((lines, index) => {
    const formatted = formatPageMarkdown(lines, bodySize)
    if (!formatted) return
    if (multiPage) {
      sections.push(`## ${t('import.pdf_page_heading', { value0: index + 1 })}\n\n${formatted}`)
    } else {
      sections.push(formatted)
    }
  })

  const body = sections.join('\n\n') || t('import.empty_document')
  const built = buildConvertedNotes(file.name, body)
  return { notes: built.notes, warnings: built.warnings }
}

function buildScannedPdfFallback(file: File, arrayBuffer: ArrayBuffer): DocumentConversionResult {
  const warnings = [t('import.pdf_scanned_warning', { value0: file.name })]
  const attachments: DocumentAttachmentDraft[] = []

  let body: string
  if (arrayBuffer.byteLength <= LIMITS.attachmentMaxBytes) {
    const placeholder = `${ASSET_SCHEME}0`
    attachments.push({
      placeholder,
      file: new File([arrayBuffer], file.name, { type: 'application/pdf' }),
    })
    body = `> [!NOTE]\n> ${t('import.pdf_scanned_notice')}\n\n${markdownLink(file.name, placeholder)}`
  } else {
    warnings.push(t('import.attachment_too_large', { value0: file.name, value1: '25 MB' }))
    body = `> [!NOTE]\n> ${t('import.pdf_scanned_notice')}`
  }

  const built = buildConvertedNotes(file.name, body, attachments)
  return { notes: built.notes, warnings: [...warnings, ...built.warnings] }
}

export function groupRunsIntoLines(runs: readonly PositionedRun[]): VisualLine[] {
  if (!runs.length) return []
  const sorted = [...runs].sort((left, right) => right.y - left.y || left.x - right.x)
  const groups: PositionedRun[][] = []

  for (const run of sorted) {
    const tolerance = Math.max(2, run.fontSize * 0.45)
    const target = groups.find((group) => Math.abs(group[0]!.y - run.y) <= tolerance)
    if (target) target.push(run)
    else groups.push([run])
  }

  return groups
    .map((group) => {
      group.sort((left, right) => left.x - right.x)
      let text = ''
      let prevEndX: number | null = null
      let weightedSize = 0
      let totalWeight = 0

      for (const run of group) {
        const piece = run.text
        if (!piece) continue
        if (prevEndX !== null && text && !/\s$/.test(text) && !/^\s/.test(piece)) {
          const gap = run.x - prevEndX
          if (gap > Math.max(1.2, run.fontSize * 0.2)) {
            text += ' '
          }
        }
        text += piece
        prevEndX = run.x + run.width
        const weight = piece.trim().length || 1
        weightedSize += run.fontSize * weight
        totalWeight += weight
      }

      return {
        text: text.replace(/\s+/g, ' ').trim(),
        y: group[0]!.y,
        fontSize: totalWeight ? weightedSize / totalWeight : group[0]!.fontSize,
      }
    })
    .filter((line) => line.text.length > 0)
}

export function formatPageMarkdown(lines: readonly VisualLine[], bodyFontSize: number): string {
  if (!lines.length) return ''
  const blocks: string[] = []
  let paragraph: string[] = []

  const flushParagraph = () => {
    if (!paragraph.length) return
    blocks.push(paragraph.join(' '))
    paragraph = []
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!
    const prev = index > 0 ? lines[index - 1]! : null
    const heading = classifyHeading(line.text, line.fontSize, bodyFontSize)
    if (heading) {
      flushParagraph()
      blocks.push(heading)
      continue
    }

    const normalized = line.text.replace(/^[\u2022\u25CF\u25E6]\s+/, '- ')
    const isList = /^(?:[-*+]\s+|\d+[.)]\s+)/.test(normalized)
    if (isList) {
      flushParagraph()
      blocks.push(normalized)
      continue
    }

    if (prev) {
      const verticalGap = prev.y - line.y
      const expectedStep = Math.max(prev.fontSize, line.fontSize, 8)
      if (verticalGap > expectedStep * 1.65) {
        flushParagraph()
      }
    }

    paragraph.push(normalized)
  }

  flushParagraph()
  return blocks.join('\n\n')
}

function classifyHeading(text: string, fontSize: number, bodyFontSize: number): string | null {
  if (text.length > 110 || /[.,;:!?]$/.test(text)) return null
  if (fontSize >= bodyFontSize * 1.45) return `## ${text}`
  if (fontSize >= bodyFontSize * 1.22 && text.length <= 80) return `### ${text}`
  return null
}

function medianFontSize(lines: readonly VisualLine[]): number {
  const entries = lines
    .map((line) => ({ size: line.fontSize, weight: line.text.replace(/\s+/g, '').length }))
    .filter((entry) => entry.weight > 0 && entry.size > 0)
    .sort((left, right) => left.size - right.size)
  if (!entries.length) return 12
  const half = entries.reduce((sum, entry) => sum + entry.weight, 0) / 2
  let seen = 0
  for (const entry of entries) {
    seen += entry.weight
    if (seen >= half) return entry.size
  }
  return entries[0]!.size
}
