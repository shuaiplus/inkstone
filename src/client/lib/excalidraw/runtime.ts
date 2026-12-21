declare const __INKSTONE_EXCALIDRAW_ASSET_PATH__: string

export function loadExcalidraw() {
  Object.assign(window, { EXCALIDRAW_ASSET_PATH: __INKSTONE_EXCALIDRAW_ASSET_PATH__ })
  return import('@excalidraw/excalidraw')
}

export async function loadExcalidrawEditor() {
  const [runtime] = await Promise.all([
    loadExcalidraw(),
    import('@excalidraw/excalidraw/index.css'),
  ])
  if (!runtime.languages.some(({ code }) => code === 'vi-VN')) {
    runtime.languages.push({ code: 'vi-VN', label: 'Tiếng Việt' })
  }
  return runtime
}
