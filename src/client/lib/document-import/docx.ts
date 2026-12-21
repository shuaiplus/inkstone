import { LIMITS } from '@shared/constants'
import { t } from '../i18n'
import { htmlToMarkdown } from '../markdown/html-to-markdown'
import {
  buildConvertedNotes,
  stripFileExtension,
  type DocumentAttachmentDraft,
  type DocumentConversionResult,
} from './shared'

const ASSET_SCHEME = 'inkstone-doc-asset://'
const SUPPORTED_IMAGE_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
}

export async function convertDocxFile(file: File): Promise<DocumentConversionResult> {
  const mammothModule = await import('mammoth/mammoth.browser.min.js')
  const mammoth = ('default' in mammothModule ? mammothModule.default : mammothModule) as typeof mammothModule
  const baseTitle = stripFileExtension(file.name)
  const attachments: DocumentAttachmentDraft[] = []
  const warnings: string[] = []
  let imageCounter = 0

  const convertImage = mammoth.images.imgElement(async (image) => {
    const mime = image.contentType.toLowerCase().split(';', 1)[0]?.trim() ?? ''
    const ext = SUPPORTED_IMAGE_EXTENSIONS[mime]
    if (!ext) {
      warnings.push(t('import.docx_unsupported_image', { value0: file.name, value1: mime || 'unknown' }))
      return { src: '' }
    }
    const buffer = await image.readAsArrayBuffer()
    if (buffer.byteLength > LIMITS.attachmentMaxBytes) {
      warnings.push(t('import.attachment_too_large', { value0: file.name, value1: '25 MB' }))
      return { src: '' }
    }
    imageCounter++
    const placeholder = `${ASSET_SCHEME}${imageCounter}`
    const imageFile = new File([buffer], `${baseTitle}-image-${imageCounter}.${ext}`, { type: mime })
    attachments.push({ placeholder, file: imageFile })
    return { src: placeholder }
  })

  const result = await mammoth.convertToHtml(
    { arrayBuffer: await file.arrayBuffer() },
    { convertImage },
  )

  const markdown = htmlToMarkdown(result.value, {
    allowImageSrc: (src) => src.startsWith(ASSET_SCHEME),
  })

  const body = markdown.trim() || (attachments.length ? '' : t('import.empty_document'))
  if (!markdown.trim() && !attachments.length) {
    warnings.push(`${file.name}: ${t('import.empty_document')}`)
  }

  const built = buildConvertedNotes(file.name, body, attachments, baseTitle)
  return { notes: built.notes, warnings: [...warnings, ...built.warnings] }
}
