import { LIMITS } from '@shared/constants'
import { parseFrontMatter } from '@shared/markdown-utils'
import { utf8ByteLength } from '@shared/text-utils'
import { stringify } from 'yaml'

export const EMPTY_DRAWING_NOTE = '%% inkstone:drawing %%\n\n```excalidraw\n```\n'

const OPENING = /^(?:---[\t ]*\r?\n(?:(?![\t ]*---[\t ]*(?:\r?\n|$))[^\r\n]*\r?\n)*---[\t ]*\r?\n[\t \r\n]*)?%% inkstone:drawing %%[\t ]*\r?\n[\t \r\n]*```excalidraw[\t ]*(\r?\n)/
const CLOSING = /(?:^|\r?\n)(```[\t ]*(?:\r?\n[\t ]*)*)$/
const INTERIOR_CLOSING = /^(?:`{3,})[\t ]*\r?$/m

export type DrawingNote = {
  source: string
  from: number
  to: number
  lineBreak: string
}

export function readDrawingNote(content: string): DrawingNote | null {
  if (!content.startsWith('%% inkstone:drawing %%') && !content.startsWith('---')) return null
  const opening = OPENING.exec(content)
  if (!opening) return null
  const from = opening[0].length
  const closing = CLOSING.exec(content.slice(from))
  if (!closing) return null
  const to = from + closing.index + closing[0].length - closing[1]!.length
  const source = content.slice(from, to)
  return INTERIOR_CLOSING.test(source) ? null : { source, from, to, lineBreak: opening[1]! }
}

export function exportDrawingNote(content: string, title: string): string | null {
  if (!readDrawingNote(content)) return null
  if (!title) return content
  const { data, body } = parseFrontMatter(content)
  return `---\n${stringify({ ...data, title })}---\n\n${body.trimStart()}`
}

export function updateDrawingNote(content: string, drawing: DrawingNote, source: string): string | null {
  const next = `${content.slice(0, drawing.from)}${source}${drawing.lineBreak}${content.slice(drawing.to)}`
  return utf8ByteLength(next) <= LIMITS.contentMaxBytes ? next : null
}
