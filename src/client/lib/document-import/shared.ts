import { LIMITS } from '@shared/constants'
import { truncateText, utf8ByteLength } from '@shared/text-utils'
import { t } from '../i18n'

export const NOTE_IMPORT_SAFE_BYTES = 1_800_000

export interface DocumentAttachmentDraft {
  placeholder: string
  file: File
}

export interface ConvertedNoteDraft {
  title: string
  content: string
  attachments: DocumentAttachmentDraft[]
}

export interface DocumentConversionResult {
  notes: ConvertedNoteDraft[]
  warnings: string[]
}

export function stripFileExtension(filename: string): string {
  const clean = filename.replace(/\\/g, '/').split('/').pop() ?? filename
  const dot = clean.lastIndexOf('.')
  const base = (dot > 0 ? clean.slice(0, dot) : clean).trim()
  return truncateText(base || clean || t('common.untitled_note'), LIMITS.titleMaxLength)
}

export function formatImportedNote(title: string, body: string): string {
  const safeTitle = truncateText(title.trim() || t('common.untitled_note'), LIMITS.titleMaxLength)
  const trimmedBody = body.trim()
  return `---\ntitle: ${JSON.stringify(safeTitle)}\n---\n\n${trimmedBody ? `${trimmedBody}\n` : ''}`
}

export function buildConvertedNotes(
  filename: string,
  body: string,
  attachments: readonly DocumentAttachmentDraft[] = [],
  baseTitle = stripFileExtension(filename),
): { notes: ConvertedNoteDraft[]; warnings: string[] } {
  const warnings: string[] = []
  const trimmed = body.trim()
  const headerBudget = utf8ByteLength(formatImportedNote(`${baseTitle} (999/999)`, ''))
  const maxBodyBytes = Math.max(64_000, NOTE_IMPORT_SAFE_BYTES - headerBudget)
  const parts = splitMarkdownBody(trimmed, maxBodyBytes)
  const total = parts.length

  if (total > 1) {
    warnings.push(t('import.split_warning', { value0: filename, value1: total }))
  }

  const notes = parts.map((part, index) => {
    const title = total === 1
      ? baseTitle
      : truncateText(`${baseTitle} (${index + 1}/${total})`, LIMITS.titleMaxLength)
    const content = formatImportedNote(title, part)
    const usedAttachments = attachments.filter((attachment) => part.includes(attachment.placeholder))
    return { title, content, attachments: usedAttachments }
  })

  return { notes, warnings }
}

export function splitMarkdownBody(body: string, maxBytes: number): string[] {
  if (!body || utf8ByteLength(body) <= maxBytes) return [body]

  const blocks = body.split(/\n{2,}/)
  const segments: string[] = []
  for (const block of blocks) {
    if (utf8ByteLength(block) <= maxBytes) {
      segments.push(block)
      continue
    }
    const lines = block.split('\n')
    for (const line of lines) {
      if (utf8ByteLength(line) <= maxBytes) {
        segments.push(line)
      } else {
        segments.push(...splitUtf8Text(line, maxBytes))
      }
    }
  }

  const chunks: string[] = []
  let current = ''
  for (const segment of segments) {
    if (!segment) continue
    const candidate = current ? `${current}\n\n${segment}` : segment
    if (utf8ByteLength(candidate) <= maxBytes) {
      current = candidate
    } else {
      if (current) chunks.push(current)
      current = segment
    }
  }
  if (current) chunks.push(current)
  return chunks.length ? chunks : ['']
}

function splitUtf8Text(text: string, maxBytes: number): string[] {
  const out: string[] = []
  let chunk = ''
  let chunkBytes = 0
  for (const char of text) {
    const charBytes = utf8ByteLength(char)
    if (chunk && chunkBytes + charBytes > maxBytes) {
      out.push(chunk)
      chunk = char
      chunkBytes = charBytes
    } else {
      chunk += char
      chunkBytes += charBytes
    }
  }
  if (chunk) out.push(chunk)
  return out
}
