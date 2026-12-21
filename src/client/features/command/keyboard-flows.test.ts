import { act, createElement, Profiler } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteSummary } from '@shared/types'
import { initI18n, t } from '../../lib/i18n'
import { api } from '../../lib/api'
import { EMPTY_DRAWING_NOTE } from '../../lib/excalidraw/drawing-note'
import { IS_MAC } from '../../lib/hotkeys'
import { useNotes } from '../../store/notes'
import { useUi } from '../../store/ui'
import { NoteList } from '../list/NoteList'
import { CommandPalette } from './CommandPalette'

const note: NoteSummary = {
  id: 'note-1', title: 'Alpha', excerpt: 'Text', folderId: null, tags: [],
  isPinned: false, isStarred: false, isArchived: false, wordCount: 1, charCount: 4,
  rev: 1, position: 0, createdAt: 1, updatedAt: 1, deletedAt: null,
}
const originalNotes = useNotes.getState()
const originalUi = useUi.getState()
const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
let root: Root
let container: HTMLDivElement
let remove: ReturnType<typeof vi.fn<(id: string) => Promise<void>>>

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  await initI18n()
  remove = vi.fn(async () => {})
  useNotes.setState({ notes: { [note.id]: note }, contents: {}, folders: [], tags: [], hydrated: true, loading: false, deleteNote: remove })
  useUi.setState({ activeNoteId: note.id, selectedIds: [note.id], recentNoteIds: [note.id], view: 'all', folderId: null, tag: null })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  if (root) await act(() => root.unmount())
  container?.remove()
  useNotes.setState(originalNotes, true)
  useUi.setState(originalUi, true)
  vi.restoreAllMocks()
  if (originalScrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('shortcut contexts', () => {
  it('opens command mode without querying note search or listing note matches', async () => {
    const search = vi.spyOn(api, 'search').mockResolvedValue({ results: [], mode: 'fts', took: 0, query: { text: '', tags: [], folder: null, starred: null, archived: null } })
    await act(() => root.render(createElement(CommandPalette, { initialQuery: '> ', onClose: vi.fn() })))
    expect(document.querySelector<HTMLInputElement>('[role="combobox"]')?.value).toBe('> ')
    expect(document.querySelector('[role="listbox"]')?.textContent).toContain(t('command.archive_current_note'))
    expect(document.querySelector('[role="listbox"]')?.textContent).not.toContain('Alpha')
    expect(search).not.toHaveBeenCalled()
  })

  it('opens note search separately from command mode', async () => {
    vi.spyOn(api, 'search').mockResolvedValue({ results: [], mode: 'fts', took: 0, query: { text: 'Alpha', tags: [], folder: null, starred: null, archived: null } })
    await act(() => root.render(createElement(CommandPalette, { initialQuery: 'Alpha', onClose: vi.fn() })))
    expect(document.querySelector<HTMLInputElement>('[role="combobox"]')?.value).toBe('Alpha')
    expect(document.querySelector('[role="listbox"]')?.textContent).toContain('Alpha')
  })

  it.each([false, true])('creates a drawing from the note list (desktop: %s)', async (desktop) => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: desktop && query.startsWith('(min-width:'), addEventListener() {}, removeEventListener() {} }))
    const create = vi.fn(async () => null)
    useNotes.setState({ createNote: create })
    await act(() => root.render(createElement(NoteList)))
    const button = (label: string) => container.querySelector<HTMLButtonElement>(`header button[aria-label="${label}"]`)
    expect(button(t('common.new_note'))).not.toBeNull()
    const drawingButton = button(t('drawing.new_note'))!
    expect(drawingButton.classList.contains('mobile-library-drawing')).toBe(!desktop)
    await act(() => drawingButton.click())
    expect(create).toHaveBeenCalledExactlyOnceWith({ title: t('drawing.untitled_note'), content: EMPTY_DRAWING_NOTE })
  })

  it('offers drawing creation in the palette quick actions', async () => {
    const create = vi.fn(async () => null)
    useNotes.setState({ createNote: create })
    const close = vi.fn()
    await act(() => root.render(createElement(CommandPalette, { onClose: close })))
    const drawing = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]'))
      .find((item) => item.textContent === t('drawing.new_note'))!
    await act(() => drawing.click())
    expect(close).toHaveBeenCalledOnce()
    expect(create).toHaveBeenCalledExactlyOnceWith({ title: t('drawing.untitled_note'), content: EMPTY_DRAWING_NOTE })
  })

  it.each([false, true])('triggers document import from the note list and command palette (desktop: %s)', async (desktop) => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: desktop && query.startsWith('(min-width:'), addEventListener() {}, removeEventListener() {} }))
    const before = useUi.getState().documentImportRequest
    await act(() => root.render(createElement(NoteList)))
    const listButton = container.querySelector<HTMLButtonElement>(`header button[aria-label="${t('import.document_action')}"]`)!
    expect(listButton).not.toBeNull()
    await act(() => listButton.click())
    expect(useUi.getState().documentImportRequest).toBe(before + 1)

    const close = vi.fn()
    await act(() => root.render(createElement(CommandPalette, { onClose: close })))
    const option = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]'))
      .find((item) => item.textContent === t('import.document_action'))!
    await act(() => option.click())
    expect(close).toHaveBeenCalledOnce()
    expect(useUi.getState().documentImportRequest).toBe(before + 2)
  })

  it('hides embedded insertion when the active drawing loads without rerendering for Markdown edits', async () => {
    vi.useFakeTimers()
    const committed = vi.fn()
    await act(() => root.render(createElement(Profiler, { id: 'command-palette', onRender: committed },
      createElement(CommandPalette, { initialQuery: '> ', onClose: vi.fn() }),
    )))
    const options = () => document.querySelector('[role="listbox"]')?.textContent
    expect(options()).toContain(t('drawing.insert'))
    expect(options()).toContain(t('drawing.new_note'))
    committed.mockClear()
    for (let i = 0; i < 40; i++) {
      await act(() => useNotes.setState({ contents: { [note.id]: `# Markdown${'a'.repeat(i)}\n\n\`\`\`excalidraw\n\`\`\`\n` } }))
    }
    expect(committed).not.toHaveBeenCalled()
    expect(options()).toContain(t('drawing.insert'))
    await act(() => useNotes.setState({ contents: { [note.id]: EMPTY_DRAWING_NOTE } }))
    expect(options()).not.toContain(t('drawing.insert'))
    expect(options()).toContain(t('drawing.new_note'))
  })

  it('deletes only from the focused note list and leaves input editing and repeated keydown alone', async () => {
    await act(() => root.render(createElement(NoteList)))
    const list = container.querySelector<HTMLElement>('[data-note-list]')!
    const input = document.createElement('input')
    list.append(input)
    const deletion = IS_MAC ? { key: 'Backspace', metaKey: true } : { key: 'Delete' }
    await act(() => input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...deletion })))
    await act(() => list.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, repeat: true, ...deletion })))
    expect(remove).not.toHaveBeenCalled()
    list.focus()
    await act(() => list.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...deletion })))
    expect(remove).toHaveBeenCalledExactlyOnceWith(note.id)
  })
})
