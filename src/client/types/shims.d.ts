


declare module 'markdown-it-task-lists' {
  import type MarkdownIt from 'markdown-it'
  const plugin: (md: MarkdownIt, options?: Record<string, unknown>) => void
  export default plugin
}

declare module 'markdown-it-footnote' {
  import type MarkdownIt from 'markdown-it'
  const plugin: (md: MarkdownIt) => void
  export default plugin
}

declare module 'markdown-it-mark' {
  import type MarkdownIt from 'markdown-it'
  const plugin: (md: MarkdownIt) => void
  export default plugin
}

declare module 'katex/dist/katex.min.css'

declare module 'prismjs/components/prism-core' {
  import Prism from 'prismjs'
  export default Prism
}

declare module 'prismjs/components/*'

declare module 'mammoth/mammoth.browser.min.js' {
  export interface MammothImage {
    contentType: string
    readAsArrayBuffer: () => Promise<ArrayBuffer>
    readAsBase64String: () => Promise<string>
  }
  export interface MammothMessage {
    type: 'warning' | 'error'
    message: string
  }
  export interface MammothResult {
    value: string
    messages: MammothMessage[]
  }
  export interface MammothImageConverter {
    __mammothBrand: 'ImageConverter'
  }
  export const images: {
    dataUri: MammothImageConverter
    imgElement: (
      handler: (image: MammothImage) => Promise<Record<string, string>>,
    ) => MammothImageConverter
  }
  export function convertToHtml(
    input: { arrayBuffer: ArrayBuffer },
    options?: {
      convertImage?: MammothImageConverter
      ignoreEmptyParagraphs?: boolean
    },
  ): Promise<MammothResult>
}
