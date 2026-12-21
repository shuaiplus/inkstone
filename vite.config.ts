import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Plugin, UserConfigFnPromise } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { inkstonePwa } from './pwa.config.ts'

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url))
const ephemeralDevState = process.env.INKSTONE_EPHEMERAL_DEV === '1'

const normalizeModuleId = (id: string) => id.replace(/\\/g, '/')
const base = '/'

const excalidraw = '@excalidraw/excalidraw'
const excalidrawFontRoot = r(`./node_modules/${excalidraw}/dist/prod/fonts`)
const excalidrawCdn = /`https:\/\/esm\.sh\/\$\{[^\r\n]*?\/dist\/prod\/`/

const excalidrawFonts = (base: string): Plugin => {
  const fonts = new Map<string, Buffer>()
  const hash = createHash('sha256')
  for (const family of readdirSync(excalidrawFontRoot).sort()) {
    if (family === 'Assistant') continue
    for (const font of readdirSync(`${excalidrawFontRoot}/${family}`).sort()) {
      if (!font.endsWith('.woff2')) continue
      const fileName = `fonts/${family}/${font}`
      const source = readFileSync(`${excalidrawFontRoot}/${family}/${font}`)
      fonts.set(fileName, source)
      hash.update(fileName).update(source)
    }
  }
  const directory = `assets/excalidraw-${hash.digest('hex').slice(0, 16)}/`
  const prefix = `${base}${directory}`

  return {
    name: 'inkstone:excalidraw-fonts',
    enforce: 'pre',
    applyToEnvironment: (environment) => environment.name === 'client',
    config: () => ({ define: { __INKSTONE_EXCALIDRAW_ASSET_PATH__: JSON.stringify(prefix) } }),
    buildStart() {
      if (this.environment.config.command !== 'build') return
      for (const [fileName, source] of fonts) {
        this.emitFile({ type: 'asset', fileName: `${directory}${fileName}`, source })
      }
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = request.url?.split('?', 1)[0]
        if (!pathname?.startsWith(prefix)) return next()
        const font = fonts.get(pathname.slice(prefix.length))
        if (!font) return next()
        response.setHeader('Content-Type', 'font/woff2')
        response.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        response.end(font)
      })
    },
    transform(code, id) {
      if (!normalizeModuleId(id).includes(`/node_modules/${excalidraw}/dist/`)) return null
      if (!excalidrawCdn.test(code)) return null
      return code.replace(excalidrawCdn, () => `new URL(${JSON.stringify(prefix)}, window.location.origin).href`)
    },
  }
}


const preservesOnDemandBoundary = (id: string) => {
  const path = normalizeModuleId(id)
  return (
    /\/node_modules\/(?:mermaid|@mermaid-js\/[^/]+|cytoscape|cytoscape-cose-bilkent|elkjs|dagre-d3-es|d3-[^/]+)\//.test(
      path,
    ) ||
    /\/node_modules\/(?:pdfjs-dist|mammoth|read-excel-file|fflate|saxen|unzipper-esm|worker-f)\//.test(
      path,
    ) ||
    path.includes(`/node_modules/${excalidraw}/`) ||
    /\/node_modules\/@lezer\/(?!common\/|highlight\/|lr\/|markdown\/)/.test(path) ||
    /\/node_modules\/prismjs\/components\/prism-(?!core(?:\.js)?$)/.test(path)
  )
}

const isLucideModule = (id: string) =>
  normalizeModuleId(id).includes('/node_modules/lucide-react/')

const isReactModule = (id: string) => {
  const path = normalizeModuleId(id)
  return (
    path.includes('/node_modules/') &&
    /react-dom|\/react\/|scheduler|use-sync-external-store|zustand/.test(path)
  )
}

const katexWoff2Only = (): Plugin => ({
  name: 'inkstone:katex-woff2-only',
  enforce: 'pre',
  transform(code, id) {
    const path = normalizeModuleId(id).split('?', 1)[0]
    if (!path.endsWith('/node_modules/katex/dist/katex.min.css')) return null


    return code.replace(
      /,\s*url\([^)]*\.woff\)\s*format\((["'])woff\1\),\s*url\([^)]*\.ttf\)\s*format\((["'])truetype\2\)/g,
      '',
    )
  },
})

const getVendorChunkName = (id: string) => {
  if (!id.includes('node_modules') || preservesOnDemandBoundary(id)) return null

  const path = normalizeModuleId(id)

  if (path.includes('/katex/') && !path.includes('.css')) return 'vendor-katex'
  if (/@codemirror|@lezer|crelt|style-mod|w3c-keyname/.test(path)) return 'vendor-editor'
  if (/markdown-it|mdurl|entities|linkify-it|punycode|uc\.micro/.test(path)) {
    return 'vendor-markdown'
  }
  if (isReactModule(id)) return 'vendor-react'

  return null
}

const config: UserConfigFnPromise = async ({ mode, command }) => ({
  base,
  plugins: [
    react(),
    excalidrawFonts(base),
    katexWoff2Only(),
    tailwindcss(),
    inkstonePwa(),
    ...(mode === 'demo'
      ? []
      : [
          (await import('@cloudflare/vite-plugin')).cloudflare({
            configPath: mode === 'kv' ? './wrangler.kv.toml' : undefined,
            persistState: !ephemeralDevState,
            ...(command === 'serve' && mode !== 'ai'
              ? { config: (worker) => { delete worker.ai } }
              : {}),
          }),
        ]),
  ],

  optimizeDeps: {
    exclude: [excalidraw],
    include: [
      '@braintree/sanitize-url',
      '@radix-ui/react-popover',
      '@radix-ui/react-tabs',
      'es6-promise-pool',
      'fuzzy',
      'lodash.debounce',
      'lodash.throttle',
      'png-chunk-text',
      'png-chunks-encode',
      'png-chunks-extract',
    ].map((dependency) => `${excalidraw} > ${dependency}`),
  },

  resolve: {
    alias: [
      { find: /^katex$/, replacement: r('./node_modules/katex/dist/katex.mjs') },
      { find: '@', replacement: r('./src/client') },
      { find: '@shared', replacement: r('./src/shared') },
    ],
  },

  server: {

    port: 7712,
    strictPort: false,
  },

  preview: {
    port: 7713,
  },

  build: {
    ...(mode === 'demo' ? { outDir: 'dist/demo' } : {}),
    target: 'esnext',
    sourcemap: false,
    chunkSizeWarningLimit: 250,
    cssMinify: 'lightningcss',
    rolldownOptions: {
      checks: {
        pluginTimings: false,
      },
      output: {
        minify: true,
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: (id) => isReactModule(id),
              priority: 40,
            },
            {
              name: 'initial',
              test: /[\\/]src[\\/]client[\\/]/,
              tags: ['$initial'],
              priority: 35,
            },
            {
              name: 'vendor-katex',
              test: (id) => (id === 'katex' || normalizeModuleId(id).includes('/katex/')) && !id.includes('.css'),
              priority: 30,
            },
            {
              name: 'vendor-icons',
              test: isLucideModule,
              priority: 25,
            },
            {
              name: getVendorChunkName,
              priority: 20,
            },
          ],
        },
      },
    },
  },
})

export default config
