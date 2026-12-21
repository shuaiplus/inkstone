import { describe, expect, it, vi } from 'vitest'
import { initI18n, t } from '../i18n'
import { convertPdfFile, formatPageMarkdown, groupRunsIntoLines } from './pdf'

const mockState = vi.hoisted(() => ({
  getDocument: vi.fn(),
}))

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: mockState.getDocument,
}))

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({
  default: '/assets/pdf.worker.min.mjs',
}))

describe('pdf import', () => {
  it('groups text runs into ordered lines and infers headings and paragraphs', () => {
    const lines = groupRunsIntoLines([
      { text: 'Report', x: 50, y: 700, width: 80, fontSize: 20, hasEOL: false },
      { text: 'Title', x: 138, y: 700, width: 60, fontSize: 20, hasEOL: true },
      { text: 'First', x: 50, y: 660, width: 40, fontSize: 12, hasEOL: false },
      { text: 'paragraph line one', x: 96, y: 660, width: 120, fontSize: 12, hasEOL: true },
      { text: 'continues here.', x: 50, y: 645, width: 90, fontSize: 12, hasEOL: true },
      { text: '\u2022 Bullet item', x: 50, y: 610, width: 90, fontSize: 12, hasEOL: true },
    ])
    const md = formatPageMarkdown(lines, 12)
    expect(md).toBe('## Report Title\n\nFirst paragraph line one continues here.\n\n- Bullet item')
  })

  it('extracts multi-page text PDF into Markdown sections', async () => {
    await initI18n()
    const destroy = vi.fn(async () => {})
    mockState.getDocument.mockReturnValueOnce({
      promise: Promise.resolve({
        numPages: 2,
        getPage: async (n: number) => ({
          getTextContent: async () => ({
            items: [
              { str: `Page ${n} heading`, dir: 'ltr', transform: [18, 0, 0, 18, 50, 720], width: 120, height: 18, fontName: 'f1', hasEOL: true },
              { str: `This is body text on page ${n} with enough words.`, dir: 'ltr', transform: [11, 0, 0, 11, 50, 680], width: 220, height: 11, fontName: 'f2', hasEOL: true },
            ],
          }),
        }),
        destroy,
      }),
    })

    const file = new File(['%PDF-1.4'], 'handbook.pdf', { type: 'application/pdf' })
    const result = await convertPdfFile(file)
    expect(destroy).toHaveBeenCalledOnce()
    expect(result.warnings).toHaveLength(0)
    expect(result.notes).toHaveLength(1)
    expect(result.notes[0]?.content).toContain(`## ${t('import.pdf_page_heading', { value0: 1 })}`)
    expect(result.notes[0]?.content).toContain(`## ${t('import.pdf_page_heading', { value0: 2 })}`)
    expect(result.notes[0]?.content).toContain('## Page 1 heading')
  })

  it('attaches original PDF with a note and warning when no text layer is present', async () => {
    await initI18n()
    const destroy = vi.fn(async () => {})
    mockState.getDocument.mockReturnValueOnce({
      promise: Promise.resolve({
        numPages: 1,
        getPage: async () => ({ getTextContent: async () => ({ items: [] }) }),
        destroy,
      }),
    })

    const file = new File(['%PDF-1.4 binary scan'], 'scanned-receipt.pdf', { type: 'application/pdf' })
    const result = await convertPdfFile(file)
    expect(result.warnings).toContain(t('import.pdf_scanned_warning', { value0: 'scanned-receipt.pdf' }))
    expect(result.notes).toHaveLength(1)
    expect(result.notes[0]?.attachments).toHaveLength(1)
    expect(result.notes[0]?.content).toContain(t('import.pdf_scanned_notice'))
    expect(result.notes[0]?.content).toContain('[scanned-receipt.pdf](<inkstone-doc-asset://0>)')
  })

  it('surfaces a localized error for password-protected PDFs', async () => {
    await initI18n()
    mockState.getDocument.mockReturnValueOnce({
      promise: Promise.reject(Object.assign(new Error('Need password'), { name: 'PasswordException' })),
    })
    const file = new File(['%PDF-1.4'], 'secret.pdf', { type: 'application/pdf' })
    await expect(convertPdfFile(file)).rejects.toThrow(t('import.pdf_password_protected'))
  })
})
