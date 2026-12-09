import { loadExcalidraw } from '../excalidraw/runtime'
import { parseDrawingScene } from '../excalidraw/scene'
import { t } from '../i18n'
import { decodeDataValue } from './data-attr'
import { drawingColor, drawingSvgUrl, sanitizeDrawingImage } from './drawing-svg'

const selector = '.excalidraw-block[data-excalidraw]'
const readOnlyContext = '.note-embed-body, .markdown-example-preview'
const latestRun = new WeakMap<HTMLElement, object>()
const cache = new Map<string, string>()
let cacheSize = 0
const CACHE_LIMIT = 4_000_000
const DRAWING_TIMEOUT = 15_000

type Outcome = { kind: 'image'; url: string } | { kind: 'empty' | 'error' }

export interface DrawingRenderHooks<T = unknown> {
  isCurrent?: () => boolean
  beforeUpdate?: () => T
  afterUpdate?: (snapshot: T) => void
}

export function configureDrawings(root: HTMLElement, dark: boolean, editable: boolean): void {
  for (const block of root.querySelectorAll<HTMLElement>(selector)) {
    const output = block.querySelector<HTMLElement>(':scope > .excalidraw-output')
    if (!output) continue
    const button = block.querySelector<HTMLButtonElement>(':scope > [data-excalidraw-edit]')
    if (editable && block.hasAttribute('data-excalidraw-line') && !block.closest(readOnlyContext)) {
      if (!button) {
        const edit = document.createElement('button')
        edit.type = 'button'
        edit.className = 'excalidraw-edit'
        edit.dataset.excalidrawEdit = ''
        edit.textContent = t('markdown.excalidraw_edit')
        block.prepend(edit)
      }
    } else {
      button?.remove()
    }
    const cached = cache.get(cacheKey(decodeDataValue(block.dataset.excalidraw), dark))
    if (cached && output.dataset.excalidrawTheme !== themeName(dark)) {
      applyOutcome(output, { kind: 'image', url: cached }, dark)
    }
  }
}

export function getDrawingEditTarget(button: HTMLElement, root: HTMLElement): { line: number; source: string } | null {
  const block = button.parentElement
  if (!button.matches('button[data-excalidraw-edit]') || !block?.matches(selector) ||
      !root.contains(block) || block.closest(readOnlyContext)) return null
  const rawLine = block.dataset.excalidrawLine
  if (!rawLine || !/^\d+$/.test(rawLine)) return null
  const line = Number(rawLine)
  return Number.isSafeInteger(line) ? { line, source: decodeDataValue(block.dataset.excalidraw) } : null
}

export async function renderPendingDrawings<T>(root: HTMLElement, dark: boolean, hooks: DrawingRenderHooks<T> = {}): Promise<void> {
  const run = {}
  latestRun.set(root, run)
  const isCurrent = () => latestRun.get(root) === run && hooks.isCurrent?.() !== false
  for (const block of root.querySelectorAll<HTMLElement>(selector)) {
    if (!isCurrent()) return
    const output = block.querySelector<HTMLElement>(':scope > .excalidraw-output')
    if (!output || output.dataset.excalidrawTheme === themeName(dark)) continue
    const encoded = block.dataset.excalidraw
    const currentBlock = () => isCurrent() && root.contains(block) &&
      output.parentElement === block && block.dataset.excalidraw === encoded
    const source = decodeDataValue(encoded)
    const key = cacheKey(source, dark)
    const cached = cache.get(key)
    let outcome: Outcome
    try {
      outcome = cached ? { kind: 'image', url: cached } : await buildDrawing(source, dark, currentBlock)
    } catch {
      outcome = { kind: 'error' }
    }
    if (!currentBlock()) continue
    if (!cached && outcome.kind === 'image') rememberDrawing(key, outcome.url)
    const snapshot = hooks.beforeUpdate?.()
    applyOutcome(output, outcome, dark, source)
    if (hooks.beforeUpdate) hooks.afterUpdate?.(snapshot as T)
  }
}

async function buildDrawing(source: string, dark: boolean, isCurrent: () => boolean): Promise<Outcome> {
  const scene = parseDrawingScene(source)
  const visible = scene.elements.filter((element) => !element.isDeleted)
  if (!visible.length) return { kind: 'empty' }

  const files = Object.fromEntries(Object.entries(scene.files).map(([id, file]) => [id, {
    ...file,
    dataURL: sanitizeDrawingImage(file.dataURL) as typeof file.dataURL,
  }]))
  const elements = visible.filter((element) =>
    element.type !== 'iframe' && element.type !== 'embeddable' &&
    (element.type !== 'image' || Boolean(element.fileId && Object.hasOwn(files, element.fileId))))
    .map((element) => ({ ...element, link: null }))
  if (!elements.length) return { kind: 'error' }

  return withDrawingTimeout(async (isTimely) => {
    const { exportToSvg } = await loadExcalidraw()
    if (!isCurrent() || !isTimely()) return { kind: 'error' }
    const background = drawingColor(scene.appState.viewBackgroundColor)
    const svg = await exportToSvg({
      elements,
      files,
      appState: {
        viewBackgroundColor: background ?? 'transparent',
        exportBackground: Boolean(background),
        exportWithDarkMode: dark,
        exportEmbedScene: false,
      },
      renderEmbeddables: false,
    })
    if (!isCurrent() || !isTimely()) return { kind: 'error' }
    const safeImages = new Set(Object.values(files).map((file) => file.dataURL as string))
    return { kind: 'image', url: drawingSvgUrl(svg, safeImages) }
  })
}

function applyOutcome(output: HTMLElement, outcome: Outcome, dark: boolean, source = ''): void {
  output.removeAttribute('aria-busy')
  output.dataset.excalidrawTheme = themeName(dark)
  output.dataset.excalidrawState = outcome.kind
  if (outcome.kind === 'image') {
    const image = document.createElement('img')
    image.alt = t('markdown.excalidraw_drawing')
    image.decoding = 'async'
    image.src = outcome.url
    output.replaceChildren(image)
  } else if (outcome.kind === 'empty') {
    output.textContent = t('markdown.excalidraw_empty')
  } else {
    const message = document.createElement('div')
    message.className = 'excalidraw-error'
    message.textContent = t('markdown.excalidraw_failed')
    const details = document.createElement('details')
    const summary = document.createElement('summary')
    summary.textContent = t('markdown.excalidraw_source')
    const pre = document.createElement('pre')
    const code = document.createElement('code')
    code.textContent = source
    pre.append(code)
    details.append(summary, pre)
    output.replaceChildren(message, details)
  }
}

function themeName(dark: boolean): string {
  return dark ? 'dark' : 'light'
}

function cacheKey(source: string, dark: boolean): string {
  return `${themeName(dark)}\u0000${source}`
}

function rememberDrawing(key: string, url: string): void {
  if (key.length + url.length > CACHE_LIMIT || cache.has(key)) return
  cache.set(key, url)
  cacheSize += key.length + url.length
  for (const [oldKey, oldUrl] of cache) {
    if (cacheSize <= CACHE_LIMIT && cache.size <= 32) break
    cache.delete(oldKey)
    cacheSize -= oldKey.length + oldUrl.length
  }
}

function withDrawingTimeout(render: (isTimely: () => boolean) => Promise<Outcome>): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    let timedOut = false
    const timer = window.setTimeout(() => {
      timedOut = true
      resolve({ kind: 'error' })
    }, DRAWING_TIMEOUT)
    render(() => !timedOut).then(resolve, reject).finally(() => window.clearTimeout(timer))
  })
}
