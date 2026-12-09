import { describe, expect, it } from 'vitest'
import { LIMITS } from '@shared/constants'
import { extractTags, parseFrontMatter } from '@shared/markdown-utils'
import { EMPTY_DRAWING_NOTE, exportDrawingNote, readDrawingNote, updateDrawingNote } from './drawing-note'

const scene = '{"elements":[],"appState":{"gridSize":null}}'

describe('dedicated drawing notes', () => {
  it('opens the new canvas and updates only its scene', () => {
    const block = readDrawingNote(EMPTY_DRAWING_NOTE)!
    expect(block.source).toBe('')
    const saved = updateDrawingNote(EMPTY_DRAWING_NOTE, block, scene)!
    expect(saved).toBe(`%% inkstone:drawing %%\n\n\`\`\`excalidraw\n${scene}\n\`\`\`\n`)
    expect(readDrawingNote(saved)?.source.trim()).toBe(scene)
  })

  it('keeps contextual tags, closing fence, and CRLF when saving', () => {
    const content = `---\r\ntags: ["sketch"]\r\n---\r\n\r\n${EMPTY_DRAWING_NOTE.replaceAll('\n', '\r\n')}`
    const saved = updateDrawingNote(content, readDrawingNote(content)!, scene)!
    expect(saved).toBe(content.replace('excalidraw\r\n', `excalidraw\r\n${scene}\r\n`))
    expect(extractTags(saved)).toEqual(['sketch'])
  })

  it('exports with one title and preserves dedicated format and tags', () => {
    const content = `---\ntitle: Old title\ntags: [sketch]\n---\n\n${EMPTY_DRAWING_NOTE}`
    const exported = exportDrawingNote(content, 'New: drawing')!
    expect(parseFrontMatter(exported).data).toEqual({ title: 'New: drawing', tags: ['sketch'] })
    expect(readDrawingNote(exported)?.source).toBe('')
    expect(exportDrawingNote('Plain note', 'Title')).toBeNull()
  })

  it.each([
    '```excalidraw\n```\n',
    `${EMPTY_DRAWING_NOTE}\nAdditional note content`,
    `Intro\n\n${EMPTY_DRAWING_NOTE}`,
    `${EMPTY_DRAWING_NOTE}\n\`\`\`excalidraw\n\`\`\``,
    EMPTY_DRAWING_NOTE.slice(0, -4),
  ])('does not treat normal notes, unclosed blocks, or multiple blocks as a canvas', (content) => {
    expect(readDrawingNote(content)).toBeNull()
  })

  it('rejects a replacement exceeding the note byte limit', () => {
    const block = readDrawingNote(EMPTY_DRAWING_NOTE)!
    expect(updateDrawingNote(EMPTY_DRAWING_NOTE, block, '\u00e9'.repeat(LIMITS.contentMaxBytes / 2))).toBeNull()
  })
})
