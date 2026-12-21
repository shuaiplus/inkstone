export interface HtmlToMarkdownOptions {
  allowImageSrc?: (src: string) => boolean
}

export function htmlToMarkdown(html: string, options: HtmlToMarkdownOptions = {}): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('script, style, meta, link, noscript').forEach((el) => el.remove())

  const walk = (node: Node, listIndent = ''): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent ?? '').replace(/\s+/g, ' ')
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return ''
    const el = node as HTMLElement
    const tag = el.tagName.toLowerCase()
    const children = () => [...el.childNodes].map((child) => walk(child, listIndent)).join('')
    switch (tag) {
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6':
        return `\n\n${'#'.repeat(Number(tag[1]))} ${children().trim()}\n\n`
      case 'p':
        return `\n\n${children().trim()}\n\n`
      case 'br':
        return '\n'
      case 'hr':
        return '\n\n---\n\n'
      case 'strong':
      case 'b': {
        const text = children().trim()
        return text ? `**${text}**` : ''
      }
      case 'em':
      case 'i': {
        const text = children().trim()
        return text ? `*${text}*` : ''
      }
      case 'del':
      case 's':
      case 'strike': {
        const text = children().trim()
        return text ? `~~${text}~~` : ''
      }
      case 'code':
        if (el.closest('pre')) return el.textContent ?? ''
        return inlineCode(el.textContent ?? '')
      case 'pre': {
        const code = el.textContent ?? ''
        const lang = /language-([a-z0-9+#-]+)/i.exec(el.querySelector('code')?.className ?? '')?.[1] ?? ''
        const fence = '`'.repeat(Math.max(3, longestRun(code, '`') + 1))
        return `\n\n${fence}${lang}\n${code.replace(/\n$/, '')}\n${fence}\n\n`
      }
      case 'blockquote':
        return `\n\n${children()
          .trim()
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n')}\n\n`
      case 'a': {
        const href = safeHref(el.getAttribute('href') ?? '', false)
        const label = children().trim() || href || ''
        return href ? markdownLink(label, href) : label
      }
      case 'img': {
        const rawSrc = (el.getAttribute('src') ?? '').trim()
        const src = rawSrc && options.allowImageSrc?.(rawSrc)
          ? rawSrc
          : safeHref(rawSrc, true)
        const alt = el.getAttribute('alt') ?? ''
        return src ? markdownLink(alt, src, true) : ''
      }
      case 'ul':
      case 'ol':
        return `\n\n${renderList(el, listIndent)}\n\n`
      case 'li':
        return children()
      case 'table': {
        const rows = [...el.querySelectorAll('tr')]
        if (!rows.length) return children()
        const cells = (row: Element) => [...row.querySelectorAll('th, td')].map((cell) =>
          walk(cell, '')
            .trim()
            .replace(/\n{2,}/g, '<br>')
            .replace(/\n/g, '<br>')
            .replace(/\|/g, '\\|'))
        const rawRows = rows.map(cells)
        const columnCount = Math.max(1, ...rawRows.map((row) => row.length))
        const pad = (row: string[]) => Array.from({ length: columnCount }, (_, index) => row[index] ?? '')
        const header = pad(rawRows[0]!)
        const lines = [
          `| ${header.join(' | ')} |`,
          `| ${header.map(() => '---').join(' | ')} |`,
          ...rawRows.slice(1).map((row) => `| ${pad(row).join(' | ')} |`),
        ]
        return `\n\n${lines.join('\n')}\n\n`
      }
      default:
        return children()
    }
  }

  return walk(doc.body)
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim()

  function renderList(list: HTMLElement, indent: string): string {
    const ordered = list.tagName.toLowerCase() === 'ol'
    const parsedStart = Number.parseInt(list.getAttribute('start') ?? '1', 10)
    const start = Number.isFinite(parsedStart) ? parsedStart : 1
    const items = [...list.children].filter((child) => child.tagName.toLowerCase() === 'li')
    const lines: string[] = []
    items.forEach((item, index) => {
      const explicit = Number.parseInt(item.getAttribute('value') ?? '', 10)
      const number = Number.isFinite(explicit) ? explicit : start + index
      const marker = ordered ? `${number}. ` : '- '
      const nested: HTMLElement[] = []
      const content = [...item.childNodes]
        .map((child) => {
          if (child.nodeType === Node.ELEMENT_NODE && /^(?:ul|ol)$/i.test((child as Element).tagName)) {
            nested.push(child as HTMLElement)
            return ''
          }
          return walk(child, indent + ' '.repeat(marker.length))
        })
        .join('')
        .trim()
        .replace(/\n{2,}/g, '\n')
      const contentLines = content ? content.split('\n') : ['']
      lines.push(`${indent}${marker}${contentLines[0]}`)
      for (const continuation of contentLines.slice(1)) {
        lines.push(`${indent}${' '.repeat(marker.length)}${continuation}`)
      }
      for (const childList of nested) {
        lines.push(renderList(childList, indent + ' '.repeat(marker.length)))
      }
    })
    return lines.join('\n')
  }
}

export function escapeMarkdownLabel(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/\\/g, '\\\\').replace(/[\[\]]/g, '\\$&')
}

export function markdownLink(label: string, url: string, image = false, labelEscaped = false): string {
  const safeLabel = labelEscaped ? label : escapeMarkdownLabel(label)
  const destination = `<${url.replace(/[\u0000-\u0020<>]/g, (value) => encodeURIComponent(value))}>`
  return `${image ? '!' : ''}[${safeLabel}](${destination})`
}

function safeHref(value: string, image: boolean): string | null {
  const href = value.trim()
  if (!href) return null
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href)?.[1]?.toLowerCase()
  if (scheme && !(image ? ['http', 'https'] : ['http', 'https', 'mailto', 'tel']).includes(scheme)) {
    return null
  }
  return href
}

function inlineCode(value: string): string {
  const content = value.replace(/[\r\n]+/g, ' ')
  const fence = '`'.repeat(Math.max(1, longestRun(content, '`') + 1))
  const pad = /^(?:\s|`)|(?:\s|`)$/.test(content) ? ' ' : ''
  return `${fence}${pad}${content}${pad}${fence}`
}

function longestRun(value: string, character: string): number {
  return Math.max(0, ...[...value.matchAll(new RegExp(`${character}+`, 'g'))].map((match) => match[0].length))
}
