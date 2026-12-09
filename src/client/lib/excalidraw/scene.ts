import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types'

export const DRAWING_IMAGE_MAX_BYTES = 1_000_000

export type DrawingScene = {
  elements: readonly ExcalidrawElement[]
  appState: { viewBackgroundColor?: string; gridSize?: number | null }
  files: BinaryFiles
}

const ELEMENT_TYPES = new Set([
  'rectangle', 'diamond', 'ellipse', 'arrow', 'line', 'freedraw', 'text', 'image',
  'frame', 'magicframe', 'embeddable', 'iframe',
])
const IMAGE_DATA = /^data:image\/(?:png|jpe?g|jfif|gif|webp|avif|bmp|x-icon|svg\+xml);base64,[a-z0-9+/]+={0,2}$/i

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !Object.hasOwn(Object.prototype, value) && value !== 'prototype'
}

function isSafeLink(value: unknown): value is string {
  if (typeof value !== 'string') return false
  return URL.canParse(value, 'https://example.invalid') &&
    ['https:', 'http:', 'mailto:', 'tel:'].includes(new URL(value, 'https://example.invalid').protocol)
}

function isElement(value: unknown): value is ExcalidrawElement {
  return isRecord(value) && isId(value.id) && typeof value.type === 'string' && ELEMENT_TYPES.has(value.type) &&
    [value.x, value.y, value.width, value.height].every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate)) &&
    (value.type !== 'image' || value.fileId == null || isId(value.fileId))
}

function pickAppState(value: unknown): DrawingScene['appState'] {
  if (!isRecord(value)) return {}
  const result: DrawingScene['appState'] = {}
  if (typeof value.viewBackgroundColor === 'string' && /^(?:#[\da-f]{3,8}|transparent)$/i.test(value.viewBackgroundColor)) {
    result.viewBackgroundColor = value.viewBackgroundColor
  }
  if (value.gridModeEnabled === false || value.gridSize === null) result.gridSize = null
  else if (typeof value.gridSize === 'number' && Number.isFinite(value.gridSize) && value.gridSize > 0 && value.gridSize <= 200) {
    result.gridSize = value.gridSize
  }
  return result
}

function referencedFiles(elements: readonly ExcalidrawElement[], files: unknown): BinaryFiles {
  const kept: BinaryFiles = {}
  if (!isRecord(files)) return kept
  for (const element of elements) {
    if (element.type !== 'image' || !isId(element.fileId) || !Object.hasOwn(files, element.fileId)) continue
    const file = files[element.fileId]
    if (!isRecord(file) || file.id !== element.fileId || typeof file.dataURL !== 'string' || !IMAGE_DATA.test(file.dataURL) ||
      typeof file.mimeType !== 'string' || !file.dataURL.startsWith(`data:${file.mimeType};base64,`) ||
      typeof file.created !== 'number' || !Number.isFinite(file.created)) throw new Error('Invalid drawing image')
    const { id, mimeType, dataURL, created } = file
    kept[element.fileId] = { id, mimeType, dataURL, created } as BinaryFiles[string]
  }
  return kept
}

export function parseDrawingScene(source: string): DrawingScene {
  if (!source.trim()) return { elements: [], appState: {}, files: {} }
  const value: unknown = JSON.parse(source)
  if (!isRecord(value) || !Array.isArray(value.elements) || !value.elements.every(isElement) ||
    ('appState' in value && !isRecord(value.appState)) || ('files' in value && !isRecord(value.files))) {
    throw new Error('Invalid drawing scene')
  }
  const elements = value.elements.filter((element) => !element.isDeleted)
    .map((element) => element.link == null || isSafeLink(element.link) ? element : { ...element, link: null })
  return { elements, appState: pickAppState(value.appState), files: referencedFiles(elements, value.files) }
}

export function compactDrawingScene(elements: readonly ExcalidrawElement[], appState: Partial<AppState>, files: BinaryFiles): DrawingScene {
  const live = elements.filter((element) => !element.isDeleted)
  return { elements: live, appState: pickAppState(appState), files: referencedFiles(live, files) }
}

export function serializeDrawingScene(scene: DrawingScene): string {
  const elements = scene.elements.filter((element) => !element.isDeleted)
  const files = referencedFiles(elements, scene.files)
  return JSON.stringify({ elements, appState: pickAppState(scene.appState), ...(Object.keys(files).length ? { files } : {}) })
}

export function drawingImageBytes(scene: DrawingScene): number {
  return Object.values(scene.files).reduce((bytes, file) => bytes + file.dataURL.length, 0)
}
