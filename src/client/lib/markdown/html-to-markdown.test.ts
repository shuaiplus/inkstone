import { describe, expect, it } from 'vitest'
import { htmlToMarkdown } from './html-to-markdown'

describe('htmlToMarkdown', () => {
  it('converts headings, emphasis, lists, and code blocks', () => {
    const md = htmlToMarkdown(
      '<h1>Title</h1><p>Hello <strong>world</strong> and <em>friends</em>.</p><ul><li>One</li><li>Two</li></ul><pre><code class="language-ts">const x = 1;</code></pre>',
    )
    expect(md).toContain('# Title')
    expect(md).toContain('Hello **world** and *friends*.')
    expect(md).toContain('- One\n- Two')
    expect(md).toContain('```ts\nconst x = 1;\n```')
  })

  it('escapes pipes and line breaks inside table cells and pads ragged rows', () => {
    const md = htmlToMarkdown(
      '<table><tr><th>Col | A</th><th>Col B</th></tr><tr><td><p>Line 1</p><p>Line 2</p></td></tr></table>',
    )
    expect(md).toBe('| Col \\| A | Col B |\n| --- | --- |\n| Line 1<br>Line 2 |  |')
  })

  it('blocks custom image schemes unless explicitly allowed', () => {
    const html = '<p><img src="inkstone-doc-asset://1" alt="diagram"><img src="javascript:alert(1)" alt="bad"></p>'
    expect(htmlToMarkdown(html)).toBe('')
    expect(htmlToMarkdown(html, { allowImageSrc: (src) => src.startsWith('inkstone-doc-asset://') })).toBe(
      '![diagram](<inkstone-doc-asset://1>)',
    )
  })
})
