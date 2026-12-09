import { isolateHistory } from '@codemirror/commands'
import { markdownLanguage } from '@codemirror/lang-markdown'
import { Transaction, type Text } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { LIMITS } from '@shared/constants'
import { utf8ByteLength } from '@shared/text-utils'

export type DrawingBlock = {
  document: Text
  from: number
  to: number
  source: string
  indent: string
}

export type DrawingSaveError = 'changed' | 'too-large'

const OPENING = /^( {0,3})(`{3,}|~{3,})[\t ]*excalidraw[\t ]*$/i
const EMPTY_FENCE = '```excalidraw\n```'

export function findDrawingBlock(doc: Text, line: number, expectedSource?: string): DrawingBlock | null {
  if (!Number.isInteger(line) || line < 0 || line >= doc.lines) return null
  const opening = doc.line(line + 1)
  const match = OPENING.exec(opening.text)
  if (!match) return null
  const indent = match[1]!
  const marker = match[2]!
  const node = markdownLanguage.parser.parse(doc.toString()).resolve(opening.from + indent.length, 1)
  const fence = node.name === 'CodeMark' ? node.parent : node
  if (fence?.name !== 'FencedCode' || fence.from !== opening.from + indent.length) return null
  const lastMark = fence.getChildren('CodeMark').at(-1)
  if (!lastMark || lastMark.from <= opening.to) return null
  const closing = doc.lineAt(lastMark.from)
  if (!new RegExp(`^ {0,3}${marker[0]}{${marker.length},}[\\t ]*$`).test(closing.text)) return null
  const from = opening.to + 1
  const to = closing.from
  const source = doc.sliceString(from, to).replace(new RegExp(`^ {0,${indent.length}}`, 'gm'), '')
  if (expectedSource !== undefined && source.trim() !== expectedSource.trim()) return null
  return { document: doc, from, to, source, indent }
}

export function insertDrawingBlock(view: EditorView, atEnd = false): { block: DrawingBlock; inserted: { from: number; to: number } } | null {
  const { state } = view
  const doc = state.doc
  const position = atEnd ? doc.length : state.selection.main.to
  const tree = markdownLanguage.parser.parse(doc.toString())
  let node = tree.resolve(position, -1)
  while (node.parent && node.parent.name !== 'Document') node = node.parent
  const afterBlock = node.name === 'Document' ? position : node.to
  const line = doc.lineAt(Math.max(position, afterBlock))
  const from = line.to
  const before = from === 0 ? '' : '\n\n'
  const after = from === doc.length ? '\n' : '\n'
  const insert = `${before}${EMPTY_FENCE}${after}`
  const changes = { from, insert }
  const result = state.changes(changes).apply(doc)
  const openingLine = result.lineAt(from + before.length).number - 1
  if (utf8ByteLength(result.toString()) > LIMITS.contentMaxBytes || !findDrawingBlock(result, openingLine, '')) return null
  view.dispatch({ changes, annotations: isolateHistory.of('full'), userEvent: 'input.insert' })
  const block = findDrawingBlock(view.state.doc, openingLine, '')
  return block ? { block, inserted: { from, to: from + insert.length } } : null
}

export function replaceDrawingBlock(view: EditorView, block: DrawingBlock, source: string): DrawingSaveError | null {
  const { state } = view
  if (!state.doc.eq(block.document)) return 'changed'
  const changes = { from: block.from, to: block.to, insert: `${block.indent}${source}\n` }
  if (utf8ByteLength(state.changes(changes).apply(state.doc).toString()) > LIMITS.contentMaxBytes) return 'too-large'
  view.dispatch({ changes, annotations: isolateHistory.of('full'), userEvent: 'input' })
  return null
}

export function cancelDrawingInsertion(view: EditorView, block: DrawingBlock, inserted: { from: number; to: number }): void {
  if (!view.state.doc.eq(block.document)) return
  view.dispatch({ changes: { ...inserted, insert: '' }, annotations: Transaction.addToHistory.of(false) })
}
