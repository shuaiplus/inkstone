import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { get, set } from 'idb-keyval'
import type { ExcalidrawInitialDataState, ExcalidrawProps, LibraryItems } from '@excalidraw/excalidraw/types'
import { LIMITS } from '@shared/constants'
import { ErrorBoundary } from '../../components/ErrorBoundary'
import { confirm, useDialogFocus, useLockScroll } from '../../components/overlay'
import { Button } from '../../components/primitives'
import { loadExcalidrawEditor } from '../../lib/excalidraw/runtime'
import { compactDrawingScene, DRAWING_IMAGE_MAX_BYTES, drawingImageBytes, parseDrawingScene, serializeDrawingScene } from '../../lib/excalidraw/scene'
import { t, useLocale, type MessageKey } from '../../lib/i18n'

export default function DrawingDialog({ source, name, userId, onSave, onClose, onRename }: {
  source: string
  name: string
  userId?: string
  onSave: (source: string) => MessageKey | null
  onClose: () => void
  onRename?: (name: string) => void
}) {
  const locale = useLocale()
  const titleId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const current = useRef<Parameters<NonNullable<ExcalidrawProps['onChange']>> | null>(null)
  const baseline = useRef<string | null>(null)
  const asking = useRef(false)
  const [ready, setReady] = useState(false)
  const [savedAt, setSavedAt] = useState(0)
  const [error, setError] = useState<MessageKey | null>(null)
  const [theme, setTheme] = useState(getTheme)
  const [engine, setEngine] = useState<Awaited<ReturnType<typeof loadExcalidrawEditor>> | null>(null)
  const libraryKey = `inkstone-excalidraw-library:${userId ?? 'local'}`
  const initialData = useMemo<ExcalidrawProps['initialData']>(() => {
    try {
      const scene = parseDrawingScene(source)
      return async (): Promise<ExcalidrawInitialDataState> => {
        const { gridSize, viewBackgroundColor } = scene.appState
        const libraryItems = await get<LibraryItems>(libraryKey).catch(() => undefined)
        return {
          elements: scene.elements,
          files: scene.files,
          libraryItems,
          scrollToContent: true,
          appState: {
            ...(viewBackgroundColor === undefined ? {} : { viewBackgroundColor }),
            ...(typeof gridSize === 'number' ? { gridSize } : {}),
            gridModeEnabled: typeof gridSize === 'number',
          },
        }
      }
    } catch {
      return undefined
    }
  }, [libraryKey, source])

  useDialogFocus(true, panel, cancel)
  useLockScroll(true)
  useEffect(() => {
    if (!initialData) return
    let active = true
    void loadExcalidrawEditor().then((loaded) => {
      if (active) setEngine(loaded)
    }, () => {
      if (active) setError('drawing.editor_unavailable')
    })
    return () => { active = false }
  }, [initialData])
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(getTheme()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasChanges()) return
      event.preventDefault()
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      observer.disconnect()
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [])

  useEffect(() => {
    if (!savedAt) return
    const timeout = window.setTimeout(() => setSavedAt(0), 2_000)
    return () => window.clearTimeout(timeout)
  }, [savedAt])

  function hasChanges() {
    if (!current.current || baseline.current === null) return false
    try {
      return serializeDrawingScene(compactDrawingScene(...current.current)) !== baseline.current
    } catch {
      return true
    }
  }

  async function requestClose() {
    if (asking.current) return
    if (hasChanges()) {
      asking.current = true
      try {
        if (!await confirm({ title: t('drawing.discard_title'), description: t('drawing.discard_description'), confirmLabel: t('drawing.discard'), tone: 'danger' })) return
      } finally {
        asking.current = false
      }
    }
    onClose()
  }

  function save() {
    if (!current.current) return
    try {
      const scene = compactDrawingScene(...current.current)
      if (drawingImageBytes(scene) > DRAWING_IMAGE_MAX_BYTES) {
        setError('drawing.images_too_large')
        return
      }
      const serialized = serializeDrawingScene(scene)
      const problem = onSave(serialized)
      setError(problem)
      if (!problem && onRename) {
        baseline.current = serialized
        setSavedAt(Date.now())
      }
    } catch {
      setError('drawing.invalid_scene')
    }
  }

  function onDialogKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || (event.target instanceof Element && event.target.closest('.excalidraw'))) return
    event.preventDefault()
    void requestClose()
  }

  const Excalidraw = engine?.Excalidraw
  const MainMenu = engine?.MainMenu
  return createPortal(
    <div ref={panel} role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby={titleId} data-drawing-dialog onKeyDown={onDialogKeyDown}
      className="app-viewport-fixed fixed z-[240] flex flex-col overflow-hidden bg-[var(--bg-editor)] pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] outline-none">
      <header className="flex min-h-12 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-3">
        <h2 id={titleId} className={onRename ? 'sr-only' : 'min-w-0 flex-1 truncate text-sm font-semibold'}>{t('drawing.title')}</h2>
        {onRename && <input type="text" value={name} maxLength={LIMITS.titleMaxLength}
          aria-label={t('drawing.note_title')} placeholder={t('drawing.untitled_note')}
          className="h-9 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 text-sm font-semibold focus:border-[var(--accent)] focus:outline-none"
          onChange={(event) => onRename(event.currentTarget.value)}
          onBlur={(event) => onRename(event.currentTarget.value.trim())}/>}
        {savedAt > 0 && <span role="status" className="text-xs text-[var(--text-secondary)]">{t('drawing.saved')}</span>}
        <Button ref={cancel} variant="secondary" onClick={() => void requestClose()}>{t(onRename ? 'common.close' : 'common.cancel')}</Button>
        <Button variant="primary" disabled={!ready} onClick={save}>{t('common.save')}</Button>
      </header>
      {(error || !initialData) && <p role="alert" className="shrink-0 px-3 py-2 text-sm text-[var(--danger)]">{t(error ?? 'drawing.invalid_scene')}</p>}
      <div className="relative min-h-0 min-w-0 flex-1">
        {Excalidraw && MainMenu && initialData ? (
          <ErrorBoundary fallback={<p role="alert" className="p-4">{t('drawing.editor_unavailable')}</p>} onError={() => setReady(false)}>
            <Excalidraw initialData={initialData} name={name} theme={theme} langCode={locale === 'zh-CN' ? 'zh-CN' : 'en'}
              autoFocus handleKeyboardGlobally={false} validateEmbeddable={false} aiEnabled={false}
              UIOptions={{ canvasActions: { toggleTheme: false } }}
              onChange={(elements, appState, files) => {
                if (appState.isLoading) return
                current.current = [elements, appState, files]
                if (baseline.current !== null) return
                try {
                  baseline.current = serializeDrawingScene(compactDrawingScene(elements, appState, files))
                  setReady(true)
                } catch {
                  setError('drawing.invalid_scene')
                }
              }}
              onLibraryChange={(items) => set(libraryKey, items).catch(() => undefined)}>
              <MainMenu>
                <MainMenu.DefaultItems.LoadScene/>
                <MainMenu.DefaultItems.SaveToActiveFile/>
                <MainMenu.DefaultItems.Export/>
                <MainMenu.DefaultItems.SaveAsImage/>
                <MainMenu.Separator/>
                <MainMenu.DefaultItems.CommandPalette/>
                <MainMenu.DefaultItems.SearchMenu/>
                <MainMenu.DefaultItems.Help/>
                <MainMenu.DefaultItems.ClearCanvas/>
                <MainMenu.DefaultItems.ChangeCanvasBackground/>
              </MainMenu>
            </Excalidraw>
          </ErrorBoundary>
        ) : !error && initialData && <p role="status" className="p-4">{t('common.loading')}</p>}
      </div>
    </div>, document.body,
  )
}

function getTheme(): 'dark' | 'light' {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}
