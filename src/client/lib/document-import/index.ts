import { LIMITS } from '@shared/constants'
import { deriveTitle } from '@shared/markdown-utils'
import type { ImportResult } from '@shared/types'
import { api } from '../api'
import { t } from '../i18n'
import type { ConvertedNoteDraft, DocumentConversionResult } from './shared'

const DOCUMENT_RE = /\.(?:pdf|docx|xlsx|csv)$/i
const LEGACY_OFFICE_RE = /\.(?:doc|xls)$/i
const MARKDOWN_RE = /\.(?:md|markdown|txt)$/i

export function isDocumentImportFile(file: Pick<File, 'name'>): boolean {
  return DOCUMENT_RE.test(file.name)
}

export function isLegacyOfficeFile(file: Pick<File, 'name'>): boolean {
  return LEGACY_OFFICE_RE.test(file.name)
}

export async function convertDocumentFile(file: File): Promise<DocumentConversionResult> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.pdf')) {
    const { convertPdfFile } = await import('./pdf')
    return convertPdfFile(file)
  }
  if (name.endsWith('.docx')) {
    const { convertDocxFile } = await import('./docx')
    return convertDocxFile(file)
  }
  if (name.endsWith('.xlsx') || name.endsWith('.csv')) {
    const { convertSpreadsheetFile } = await import('./spreadsheet')
    return convertSpreadsheetFile(file)
  }
  throw new Error(`Unsupported document format: ${file.name}`)
}

export interface DocumentImportOptions {
  mode: 'transfer' | 'workspace'
  sendTransfer?: (files: File[]) => Promise<ImportResult>
  uploadFile?: (file: File) => Promise<{ url: string }>
  createNote?: (input: { title: string; content: string; open: boolean }) => Promise<string | null>
  convertFile?: (file: File) => Promise<DocumentConversionResult>
}

export async function importDocuments(
  files: readonly File[],
  options: DocumentImportOptions,
): Promise<ImportResult> {
  if (files.length > LIMITS.importFilesMax) {
    throw new Error(t('import.too_many_files', { value0: LIMITS.importFilesMax }))
  }
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0)
  if (
    !Number.isSafeInteger(totalBytes) ||
    totalBytes > LIMITS.importUploadMaxBytes ||
    files.some((file) => file.size > LIMITS.importUploadMaxBytes)
  ) {
    throw new Error(t('import.upload_too_large', { value0: '64 MB' }))
  }

  const uploadFile = options.uploadFile ?? ((file: File) => api.files.upload(file))
  const convertFile = options.convertFile ?? convertDocumentFile

  const result: ImportResult = {
    createdNotes: 0,
    updatedNotes: 0,
    skippedNotes: 0,
    createdFolders: 0,
    createdAttachments: 0,
    skippedAttachments: 0,
    warnings: [],
  }

  const passthroughFiles: File[] = []
  const preparedNotes: ConvertedNoteDraft[] = []

  for (const file of files) {
    if (isLegacyOfficeFile(file)) {
      result.warnings.push(t('import.legacy_office_unsupported', { value0: file.name }))
      continue
    }

    if (!isDocumentImportFile(file)) {
      passthroughFiles.push(file)
      continue
    }

    try {
      const converted = await convertFile(file)
      result.warnings.push(...converted.warnings)
      for (const note of converted.notes) {
        const finalized = await resolveNoteAttachments(note, uploadFile, result)
        preparedNotes.push(finalized)
      }
    } catch (error) {
      result.warnings.push(`${file.name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  if (options.mode === 'transfer') {
    const virtualMarkdownFiles = preparedNotes.map((note, index) => {
      const base = safeFilename(note.title) || `document-${index + 1}`
      return new File([note.content], `${base}.md`, { type: 'text/markdown;charset=utf-8' })
    })
    const batch = [...passthroughFiles, ...virtualMarkdownFiles]
    if (batch.length && options.sendTransfer) {
      const transferResult = await options.sendTransfer(batch)
      result.createdNotes += transferResult.createdNotes
      result.updatedNotes += transferResult.updatedNotes
      result.skippedNotes += transferResult.skippedNotes
      result.createdFolders += transferResult.createdFolders
      result.createdAttachments += transferResult.createdAttachments
      result.skippedAttachments += transferResult.skippedAttachments
      result.warnings.push(...transferResult.warnings)
    }
    return result
  }

  const createNote = options.createNote
  if (!createNote) throw new Error('Missing workspace note creator')

  let opened = false
  for (const file of passthroughFiles) {
    if (!MARKDOWN_RE.test(file.name)) {
      result.warnings.push(t('import.unsupported_file', { value0: file.name }))
      continue
    }
    try {
      if (file.size > LIMITS.contentMaxBytes) {
        throw new Error(t('import.note_too_large'))
      }
      const content = await file.text()
      const title = deriveTitle(content, file.name.replace(MARKDOWN_RE, ''))
      const id = await createNote({ title, content, open: !opened })
      if (id) {
        opened = true
        result.createdNotes++
      }
    } catch (error) {
      result.warnings.push(`${file.name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  for (const note of preparedNotes) {
    const id = await createNote({ title: note.title, content: note.content, open: !opened })
    if (id) {
      opened = true
      result.createdNotes++
    }
  }

  return result
}

async function resolveNoteAttachments(
  note: ConvertedNoteDraft,
  uploadFile: (file: File) => Promise<{ url: string }>,
  result: ImportResult,
): Promise<ConvertedNoteDraft> {
  if (!note.attachments.length) return note
  let content = note.content
  for (const attachment of note.attachments) {
    try {
      const uploaded = await uploadFile(attachment.file)
      content = content.replaceAll(attachment.placeholder, uploaded.url)
      result.createdAttachments++
    } catch (error) {
      result.skippedAttachments++
      const escaped = attachment.placeholder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      content = content
        .replace(new RegExp(`!?\\[[^\\]]*\\]\\(<?${escaped}>?\\)`, 'g'), '')
        .replace(/\n{3,}/g, '\n\n')
      result.warnings.push(
        t('import.attachment_upload_failed', {
          value0: attachment.file.name,
          value1: error instanceof Error ? error.message : String(error),
        }),
      )
    }
  }
  return { ...note, content, attachments: [] }
}

function safeFilename(title: string): string {
  return title.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
}
