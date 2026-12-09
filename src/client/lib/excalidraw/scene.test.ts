import { describe, expect, it } from 'vitest'
import { drawingImageBytes, parseDrawingScene, serializeDrawingScene } from './scene'

const element = (id: string, extra: Record<string, unknown> = {}) => ({
  id, type: 'rectangle', x: 10, y: 20, width: 40, height: 50, isDeleted: false, ...extra,
})
const dataURL = 'data:image/png;base64,iVBORw0KGgo='
const file = (id: string) => ({ id, mimeType: 'image/png', dataURL, created: 1, lastRetrieved: 42 })

describe('Excalidraw Markdown scene', () => {
  it('parses a blank fence and emits compact JSON', () => {
    expect(serializeDrawingScene(parseDrawingScene('  \n'))).toBe('{"elements":[],"appState":{}}')
  })

  it('round-trips live elements and referenced inline images with minimal app state', () => {
    const source = JSON.stringify({
      elements: [element('shape'), element('image', { type: 'image', fileId: 'file' }), element('removed', { isDeleted: true, type: 'image', fileId: 'unused' })],
      appState: { viewBackgroundColor: '#fff', gridModeEnabled: false, gridSize: 20, zoom: { value: 2 }, selectedElementIds: { shape: true } },
      files: { file: file('file'), unused: file('unused') },
    })
    const scene = parseDrawingScene(source)
    const compact = serializeDrawingScene(scene)
    expect(parseDrawingScene(compact)).toEqual(scene)
    expect(scene.elements.map(({ id }) => id)).toEqual(['shape', 'image'])
    expect(scene.appState).toEqual({ viewBackgroundColor: '#fff', gridSize: null })
    expect(scene.files).toEqual({ file: { id: 'file', mimeType: 'image/png', dataURL, created: 1 } })
    expect(drawingImageBytes(scene)).toBe(dataURL.length)
  })

  it('keeps grid spacing when enabled and removes unsafe links', () => {
    const scene = parseDrawingScene(JSON.stringify({ elements: [element('shape', { link: 'javascript:alert(1)' })], appState: { gridSize: 20 } }))
    expect(scene.elements[0]?.link).toBeNull()
    expect(scene.appState.gridSize).toBe(20)
  })

  it.each(['{invalid', 'null', '{}', '{"elements":[null]}', '{"elements":[],"files":[]}'])('rejects invalid scene %s', (source) => {
    expect(() => parseDrawingScene(source)).toThrow()
  })

  it('does not load remote image data from imported scenes', () => {
    const source = JSON.stringify({ elements: [element('image', { type: 'image', fileId: 'file' })], files: { file: { ...file('file'), dataURL: 'https://example.com/image.png' } } })
    expect(() => parseDrawingScene(source)).toThrow('Invalid drawing image')
  })
})
