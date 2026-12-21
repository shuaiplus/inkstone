import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { initI18n, t } from '../i18n'
import { drawingSvgUrl, sanitizeDrawingImage } from './drawing-svg'
import { enhancePreview, getDrawingEditTarget, renderPendingDrawings } from './enhance'
import { renderMarkdown, renderMarkdownBlocks } from './renderer'

const { loadExcalidraw, exportToSvg } = vi.hoisted(() => ({
  loadExcalidraw: vi.fn(),
  exportToSvg: vi.fn(),
}))
vi.mock('../excalidraw/runtime', () => ({ loadExcalidraw }))

const options = { math: false, mermaid: false, dark: false }
const valid = (id: string) => JSON.stringify({
  elements: [{ id, type: 'rectangle', x: 0, y: 0, width: 100, height: 50, link: 'https://remote.invalid' }],
  appState: { viewBackgroundColor: '#fff' },
})
const fence = (body: string) => `\`\`\`excalidraw\n${body}\n\`\`\``
function rootFor(markdown: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown(markdown).html
  return root
}
function svg(markup: string): SVGSVGElement {
  return new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">${markup}</svg>`, 'image/svg+xml').documentElement as unknown as SVGSVGElement
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

beforeAll(async () => {
  await initI18n()
})
beforeEach(() => {
  exportToSvg.mockReset().mockResolvedValue(svg('<path fill="#333" d="M0 0 L20 20"/>'))
  loadExcalidraw.mockReset().mockResolvedValue({ exportToSvg })
})

describe('drawing preview fences', () => {
  it('uses absolute Markdown lines and matches exact reusable source', async () => {
    const source = ['---', 'title: Notebook', '---', '', '::: details Drawing', '',
      '  ~~~~ EXCALIDRAW', '  {"elements":[]}', '  ~~~~', ':::'].join('\r\n')
    const root = rootFor(source)
    await enhancePreview(root, { ...options, editableDrawings: true })
    const button = root.querySelector<HTMLButtonElement>('[data-excalidraw-edit]')!
    expect(getDrawingEditTarget(button, root)).toEqual({ line: 6, source: '{"elements":[]}\n' })
    expect(root.querySelector('[data-excalidraw]')?.getAttribute('data-line')).toBe('6')
    expect(renderMarkdownBlocks(source).blocks.some((block) => block.html.includes('data-excalidraw-line="6"'))).toBe(true)
  })

  it('keeps tab and directive source maps, but does not edit examples, embedded notes, open fences, or synthetic HTML', async () => {
    const tabs = rootFor(['::::{tab-set}', ':::{tab-item} Diagram', '', fence('{"elements":[]}'), ':::', '::::'].join('\n'))
    await enhancePreview(tabs, { ...options, editableDrawings: true })
    expect(getDrawingEditTarget(tabs.querySelector('[data-excalidraw-edit]')!, tabs)?.line).toBe(3)

    const open = rootFor('```excalidraw\n{"elements":[]}')
    const quoted = rootFor(fence('{"elements":[]}').split('\n').map((line) => `> ${line}`).join('\n'))
    const metadata = rootFor('```excalidraw [Title]\n{"elements":[]}\n```')
    const example = rootFor(`\`\`\`\`markdown-example\n${fence('{"elements":[]}')}\n\`\`\`\``)
    const embedded = document.createElement('div')
    const body = document.createElement('div')
    body.className = 'note-embed-body'
    body.innerHTML = renderMarkdown(fence('{"elements":[]}')).html
    embedded.append(body)
    for (const root of [open, quoted, metadata, example, embedded]) {
      await enhancePreview(root, { ...options, editableDrawings: true })
      expect(root.querySelector('[data-excalidraw]')).not.toBeNull()
      expect(root.querySelector('[data-excalidraw-edit]')).toBeNull()
    }
    const synthetic = rootFor('<section class="excalidraw-block" data-excalidraw="{}" data-excalidraw-line="0" data-excalidraw-placeholder="guess"><button data-excalidraw-edit>Edit</button><div class="excalidraw-output"></div></section>')
    expect(synthetic.querySelector('[data-excalidraw], [data-excalidraw-edit]')).toBeNull()
  })

  it('leaves shared/read-only previews without edit actions and loads no runtime for invalid or empty scenes', async () => {
    const root = rootFor(`${fence('')}\n\n${fence('<img src=x onerror=alert(1)>')}`)
    await enhancePreview(root, options)
    await renderPendingDrawings(root, false)
    expect(loadExcalidraw).not.toHaveBeenCalled()
    expect(root.querySelector('[data-excalidraw-edit]')).toBeNull()
    expect(root.querySelector('[data-excalidraw-state="empty"]')?.textContent).toBe(t('markdown.excalidraw_empty'))
    expect(root.querySelector('[data-excalidraw-state="error"] pre')?.textContent).toBe('<img src=x onerror=alert(1)>\n')
    expect(root.querySelector('img')).toBeNull()
  })

  it('loads static SVG lazily, opts out of active embeds, and renders per theme', async () => {
    const root = rootFor(fence(valid('lazy')))
    await enhancePreview(root, { ...options, editableDrawings: true })
    expect(loadExcalidraw).not.toHaveBeenCalled()
    await renderPendingDrawings(root, false)
    expect(exportToSvg).toHaveBeenLastCalledWith(expect.objectContaining({
      elements: [expect.objectContaining({ id: 'lazy', link: null })],
      appState: expect.objectContaining({ exportWithDarkMode: false, exportEmbedScene: false }),
      renderEmbeddables: false,
    }))
    expect(root.querySelector('[data-excalidraw-state="image"] img')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml,/)
    expect(root.querySelector('svg')).toBeNull()
    await renderPendingDrawings(root, true)
    expect(exportToSvg).toHaveBeenLastCalledWith(expect.objectContaining({
      appState: expect.objectContaining({ exportWithDarkMode: true }),
    }))
    expect(root.querySelector('[data-excalidraw-theme="dark"] img')).not.toBeNull()
    expect(getDrawingEditTarget(root.querySelector('[data-excalidraw-edit]')!, root)?.line).toBe(0)
  })

  it('renders embedded SVG images only after sanitizing the file passed to export', async () => {
    const image = svg('<rect width="40" height="20" style="fill:#0a0"/><script>bad()</script><image href="https://remote.invalid/logo.png"/>')
    const unsafe = `data:image/svg+xml;base64,${btoa(new XMLSerializer().serializeToString(image))}`
    const scene = JSON.stringify({
      elements: [{ id: 'image', type: 'image', x: 0, y: 0, width: 40, height: 20, fileId: 'file' }],
      files: { file: { id: 'file', mimeType: 'image/svg+xml', dataURL: unsafe, created: 1 } },
    })
    exportToSvg.mockImplementationOnce(async ({ files }) => svg(`<image href="${files.file.dataURL}"/>`))
    const root = rootFor(fence(scene))
    await renderPendingDrawings(root, false)
    const url = root.querySelector('img')!.getAttribute('src')!
    const exported = decodeURIComponent(url.slice(url.indexOf(',') + 1))
    const inline = /data:image\/svg\+xml;base64,([\w+/=]+)/.exec(exported)![1]!
    const sanitized = atob(inline)
    expect(sanitized).toContain('fill="#0a0"')
    expect(sanitized).not.toMatch(/<script|remote\.invalid|style=/)
    expect(sanitized).not.toBe(new XMLSerializer().serializeToString(image))
    expect(() => sanitizeDrawingImage(`data:image/svg+xml;base64,${btoa('<!DOCTYPE svg><svg/>')}`)).toThrow()
  })

  it('shows source on export failure and ignores superseded theme renders and detached blocks', async () => {
    const failure = rootFor(fence(valid('reject')))
    exportToSvg.mockRejectedValueOnce(new Error('runtime failed'))
    await renderPendingDrawings(failure, false)
    expect(failure.querySelector('pre')?.textContent?.trim()).toBe(valid('reject'))

    const root = rootFor(fence(valid('stale')))
    const light = deferred<SVGSVGElement>()
    exportToSvg.mockReturnValueOnce(light.promise)
    const stale = renderPendingDrawings(root, false)
    await Promise.resolve()
    await renderPendingDrawings(root, true)
    light.resolve(svg('<path fill="red"/>'))
    await stale
    expect(root.querySelector('[data-excalidraw-theme="light"]')).toBeNull()
    expect(root.querySelector('[data-excalidraw-theme="dark"] img')).not.toBeNull()

    const pending = deferred<SVGSVGElement>()
    exportToSvg.mockReturnValueOnce(pending.promise)
    const detached = rootFor(fence(valid('detached')))
    const output = detached.querySelector('.excalidraw-output')!
    const done = renderPendingDrawings(detached, false)
    await Promise.resolve()
    detached.replaceChildren()
    pending.resolve(svg('<path/>'))
    await done
    expect(output.querySelector('img')).toBeNull()
  })
})

describe('SVG isolation', () => {
  it('keeps drawing primitives, local references and inline assets but strips active content and remote requests', () => {
    const url = drawingSvgUrl(svg(`
      <script>bad()</script><foreignObject><iframe src="https://remote.invalid"/></foreignObject>
      <style class="style-fonts">@font-face { font-family: Excalifont; src: url(data:font/woff2;base64,AA==); }
      @font-face {font-family: Remote; src: url(https://remote.invalid/font); } @import 'https://remote.invalid';</style>
      <defs><symbol id="local"><image href="data:image/png;base64,AA=="/></symbol></defs>
      <use href="#local" filter="invert(93%) hue-rotate(180deg)"/><use href="https://remote.invalid#external"/>
      <rect stroke="url(https://remote.invalid)" fill="url(#local)" style="fill: red" onload="bad()"/>
      <image href="data:image/svg+xml;base64,AA=="/><path d="M0 0 L2 2"/>
      <text>&lt;script&gt;drawing text&lt;/script&gt;</text>
    `))
    const serialized = decodeURIComponent(url.slice(url.indexOf(',') + 1))
    expect(serialized).not.toMatch(/<script|foreignObject|<iframe|https:\/\/remote|onload=|style=|image\/svg\+xml/)
    expect(serialized).toContain('href="#local"')
    expect(serialized).toContain('fill="url(#local)"')
    expect(serialized).toContain('filter="invert(93%) hue-rotate(180deg)"')
    expect(serialized).toContain('data:image/png;base64,AA==')
    expect(serialized).toContain('data:font/woff2;base64,AA==')
    expect(serialized).toContain('&lt;script&gt;drawing text&lt;/script&gt;')
  })
})
