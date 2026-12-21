import { describe, expect, it, vi } from 'vitest'
import { LIMITS } from '@shared/constants'
import { utf8ByteLength } from '@shared/text-utils'
import { initI18n, t } from '../i18n'
import { buildConvertedNotes, stripFileExtension } from './shared'
import { importDocuments } from './index'

describe('document import shared helpers and orchestrator', () => {
  it('strips file extensions cleanly and splits oversized bodies under the note byte limit', async () => {
    await initI18n()
    expect(stripFileExtension('folder/quarterly.report.docx')).toBe('quarterly.report')
    const paragraph = 'a'.repeat(500_000)
    const body = [paragraph, paragraph, paragraph, paragraph].join('\n\n')
    const built = buildConvertedNotes('large.pdf', body)
    expect(built.notes.length).toBeGreaterThan(1)
    expect(built.warnings).toHaveLength(1)
    for (const note of built.notes) {
      expect(utf8ByteLength(note.content)).toBeLessThanOrEqual(LIMITS.contentMaxBytes)
    }
  })

  it('warns on legacy .doc/.xls files and forwards converted notes in transfer mode', async () => {
    await initI18n()
    const sendTransfer = vi.fn(async (batch: File[]) => ({
      createdNotes: batch.length,
      updatedNotes: 0,
      skippedNotes: 0,
      createdFolders: 0,
      createdAttachments: 0,
      skippedAttachments: 0,
      warnings: [],
    }))
    const uploadFile = vi.fn(async (file: File) => ({ url: `/api/files/${file.name}` }))
    const legacy = new File(['old'], 'legacy.doc', { type: 'application/msword' })
    const csv = new File(['A,B\n1,2'], 'sheet.csv', { type: 'text/csv' })
    const md = new File(['# Existing'], 'note.md', { type: 'text/markdown' })

    const result = await importDocuments([legacy, csv, md], {
      mode: 'transfer',
      sendTransfer,
      uploadFile,
    })

    expect(sendTransfer).toHaveBeenCalledTimes(1)
    const sentNames = sendTransfer.mock.calls[0]![0].map((f) => f.name)
    expect(sentNames).toEqual(['note.md', 'sheet.md'])
    expect(result.createdNotes).toBe(2)
    expect(result.warnings).toContain(t('import.legacy_office_unsupported', { value0: 'legacy.doc' }))
  })

  it('creates contextual notes in workspace mode and strips placeholder links if attachment upload fails', async () => {
    await initI18n()
    const created: { title: string; content: string; open: boolean }[] = []
    const result = await importDocuments(
      [
        new File(['stub'], 'scan.pdf', { type: 'application/pdf' }),
        new File(['X,Y\n1,2'], 'table.csv', { type: 'text/csv' }),
      ],
      {
        mode: 'workspace',
        uploadFile: async () => {
          throw new Error('offline')
        },
        convertFile: async (file) => file.name.endsWith('.pdf')
          ? {
              notes: [{
                title: 'scan',
                content: '---\ntitle: "scan"\n---\n\n> [!NOTE]\n> Scanned\n\n[scan.pdf](inkstone-doc-asset://0)\n',
                attachments: [{ placeholder: 'inkstone-doc-asset://0', file }],
              }],
              warnings: ['scan warning'],
            }
          : {
              notes: [{ title: 'table', content: '---\ntitle: "table"\n---\n\n| X | Y |\n| --- | --- |\n| 1 | 2 |\n', attachments: [] }],
              warnings: [],
            },
        createNote: async (input) => {
          created.push(input)
          return `id-${created.length}`
        },
      },
    )

    expect(created).toHaveLength(2)
    expect(created[0]?.open).toBe(true)
    expect(created[1]?.open).toBe(false)
    expect(created[0]?.content).not.toContain('inkstone-doc-asset://')
    expect(result.createdNotes).toBe(2)
    expect(result.skippedAttachments).toBe(1)
    expect(result.warnings.length).toBeGreaterThanOrEqual(2)
  })
})
