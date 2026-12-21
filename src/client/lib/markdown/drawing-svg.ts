const SVG_NS = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'
const tags = new Set([
  'svg', 'g', 'defs', 'symbol', 'use', 'image', 'path', 'rect', 'ellipse', 'circle',
  'line', 'polyline', 'polygon', 'text', 'tspan', 'clipPath', 'mask', 'linearGradient',
  'radialGradient', 'stop', 'pattern',
])
const attributes = new Set([
  'viewBox', 'width', 'height', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'rx', 'ry', 'r',
  'dx', 'dy', 'd', 'points', 'transform', 'preserveAspectRatio', 'opacity', 'stroke-width',
  'stroke-opacity', 'fill-opacity', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap',
  'stroke-linejoin', 'stroke-miterlimit', 'fill-rule', 'clip-rule', 'font-size', 'font-weight',
  'text-anchor', 'direction', 'dominant-baseline', 'clipPathUnits', 'maskUnits', 'maskContentUnits',
  'gradientUnits', 'gradientTransform', 'offset', 'stop-opacity', 'patternUnits',
  'patternContentUnits', 'patternTransform',
])
const id = /^[A-Za-z0-9_.:-]{1,200}$/
const fragment = /^#[A-Za-z0-9_.:-]{1,200}$/
const localPaint = /^url\(#[A-Za-z0-9_.:-]{1,200}\)$/
const color = /^(?:#[\da-f]{3,8}|[a-z]+|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([a-z0-9.%+\s,/-]+\))$/i
const filter = /^(?:none|(?:(?:invert|hue-rotate|saturate|brightness|contrast|grayscale|sepia)\([\d.+-]+(?:%|deg)?\)\s*)+)$/
const inlineFont = /@font-face\s*\{\s*font-family:\s*([a-z0-9 _-]{1,80});\s*src:\s*url\((data:font\/woff2;base64,[a-z0-9+/]+=*)\);\s*\}/gi
const embeddedSvg = /^data:image\/svg\+xml;base64,([A-Za-z0-9+/]+={0,2})$/i
const safePrimitives = 'path, rect, ellipse, circle, line, polyline, polygon, text, image[href], use[href]'

function isInlineRaster(value: string): boolean {
  return /^data:image\/(?:png|jpe?g|jfif|gif|webp|avif|bmp|x-icon);base64,[A-Za-z0-9+/]+={0,2}$/i.test(value)
}

export function sanitizeDrawingImage(value: string): string {
  if (isInlineRaster(value)) return value
  const encoded = embeddedSvg.exec(value)?.[1]
  if (!encoded) throw new Error('Unsupported drawing image')
  const bytes = Uint8Array.from(atob(encoded), (byte) => byte.charCodeAt(0))
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(xml)) throw new Error('Invalid drawing image')
  const document = new DOMParser().parseFromString(xml, 'image/svg+xml')
  const clean = copyNode(document.documentElement, document)
  if (clean?.localName !== 'svg' || !clean.querySelector(safePrimitives)) throw new Error('Invalid drawing image')
  const cleanBytes = new TextEncoder().encode(new XMLSerializer().serializeToString(clean))
  let binary = ''
  for (let offset = 0; offset < cleanBytes.length; offset += 0x4000) {
    binary += String.fromCharCode(...cleanBytes.subarray(offset, offset + 0x4000))
  }
  return `data:image/svg+xml;base64,${btoa(binary)}`
}

export function drawingColor(value: string | undefined): string | undefined {
  return value && color.test(value) ? value : undefined
}

function copyNode(node: Element, document: Document, safeImages?: ReadonlySet<string>): SVGElement | null {
  if (node.namespaceURI !== SVG_NS) return null
  const tag = node.localName
  if (safeImages && tag === 'style' && node.getAttribute('class') === 'style-fonts') {
    const fonts = [...(node.textContent ?? '').matchAll(inlineFont)]
      .map((match) => `@font-face{font-family:"${match[1]}";src:url(${match[2]});}`)
    if (!fonts.length) return null
    const style = document.createElementNS(SVG_NS, 'style')
    style.textContent = fonts.join('\n')
    return style
  }
  if (!tags.has(tag)) return null

  const clean = document.createElementNS(SVG_NS, tag)
  for (const { name, localName, namespaceURI, value } of node.attributes) {
    if (localName === 'href' && (namespaceURI === null || namespaceURI === XLINK_NS)) {
      if ((tag === 'image' && (isInlineRaster(value) || safeImages?.has(value))) ||
          (tag === 'use' && fragment.test(value))) {
        clean.setAttribute('href', value)
      }
      continue
    }
    if (namespaceURI !== null && namespaceURI !== SVG_NS) continue
    if (name === 'style' && !safeImages) {
      for (const declaration of value.split(';')) {
        const parts = /^\s*([a-z-]+)\s*:\s*(.+?)\s*$/.exec(declaration)
        if (parts && isAllowedAttribute(parts[1]!, parts[2]!)) clean.setAttribute(parts[1]!, parts[2]!)
      }
    } else if (isAllowedAttribute(name, value)) {
      clean.setAttribute(name, value)
    }
  }
  if (tag === 'text' || tag === 'tspan') clean.setAttribute('white-space', 'pre')
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE && (tag === 'text' || tag === 'tspan')) {
      clean.append(document.createTextNode(child.textContent ?? ''))
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const safeChild = copyNode(child as Element, document, safeImages)
      if (safeChild) clean.append(safeChild)
    }
  }
  return clean
}

function isAllowedAttribute(name: string, value: string): boolean {
  return attributes.has(name) ||
    (name === 'id' && id.test(value)) ||
    (['fill', 'stroke', 'stop-color'].includes(name) && (color.test(value) || localPaint.test(value))) ||
    (['clip-path', 'mask', 'filter'].includes(name) && localPaint.test(value)) ||
    (name === 'filter' && filter.test(value)) ||
    (name === 'font-family' && /^[A-Za-z0-9 _,'"-]+$/.test(value))
}

export function drawingSvgUrl(svg: SVGSVGElement, safeImages: ReadonlySet<string> = new Set()): string {
  const clean = copyNode(svg, svg.ownerDocument, safeImages)
  if (clean?.localName !== 'svg') throw new Error('Invalid drawing SVG')
  return `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(clean))}`
}
