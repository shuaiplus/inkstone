import { afterEach, expect, it } from 'vitest'
import { history, redo, undo } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { LIMITS } from '@shared/constants'
import { cancelDrawingInsertion, findDrawingBlock, insertDrawingBlock, replaceDrawingBlock } from './drawing-block'

let view: EditorView | undefined
afterEach(() => view?.destroy())

function editor(doc: string, anchor = 0) {
  view = new EditorView({ state: EditorState.create({ doc, selection: { anchor }, extensions: history() }) })
  return view
}

it('replaces only the selected fence body, preserves its markers and whitespace, and supports undo/redo', () => {
  const doc = '# Heading\n\n```excalidraw\n{}\n```\n\n  ~~~~excalidraw\n  {}\n  ~~~~~  \n\nAfter\n'
  const target = editor(doc)
  const block = findDrawingBlock(target.state.doc, 6, '{}\n')!
  expect(block.source).toBe('{}\n')
  expect(replaceDrawingBlock(target, block, '{"elements":[]}')).toBeNull()
  expect(target.state.doc.toString()).toBe(doc.replace('\n  {}\n', '\n  {"elements":[]}\n'))
  expect(undo(target)).toBe(true)
  expect(target.state.doc.toString()).toBe(doc)
  expect(redo(target)).toBe(true)
  expect(target.state.doc.toString()).toContain('  {"elements":[]}' )
})

it('rejects stale edits and over-limit UTF-8 without changing Markdown', () => {
  const doc = '```excalidraw\n```'
  const target = editor(doc)
  const block = findDrawingBlock(target.state.doc, 0)!
  expect(replaceDrawingBlock(target, block, '\u00e9'.repeat(LIMITS.contentMaxBytes / 2))).toBe('too-large')
  expect(target.state.doc.toString()).toBe(doc)
  target.dispatch({ changes: { from: 0, insert: 'New paragraph\n\n' } })
  expect(replaceDrawingBlock(target, block, '{"elements":[]}')).toBe('changed')
  expect(target.state.doc.toString()).toBe(`New paragraph\n\n${doc}`)
})

it('inserts a blank drawing after the current Markdown block without replacing text and removes it on cancel', () => {
  const doc = 'Existing paragraph\ncontinued\n\nAnother block'
  const target = editor(doc, 5)
  const result = insertDrawingBlock(target)!
  expect(target.state.doc.toString()).toBe('Existing paragraph\ncontinued\n\n```excalidraw\n```\n\n\nAnother block')
  expect(result.block.source).toBe('')
  cancelDrawingInsertion(target, result.block, result.inserted)
  expect(target.state.doc.toString()).toBe(doc)
  expect(undo(target)).toBe(false)
})

it('ignores an unclosed fence and a drawing example inside a different fenced language', () => {
  for (const [doc, line] of [['```excalidraw\n{"elements":[]}', 0], ['````markdown\n```excalidraw\n{}\n```\n````', 1]] as const) {
    const state = EditorState.create({ doc })
    expect(findDrawingBlock(state.doc, line)).toBeNull()
  }
})
