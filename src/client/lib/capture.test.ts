import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./api', () => ({
  CLIENT_ID: 'test-client',
  ApiError: class ApiError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      message: string,
    ) {
      super(message)
      this.name = 'ApiError'
    }
  },
  api: { capture: { url: vi.fn() } },
}))
vi.mock('./db', () => ({
  localDb: {},
  publishBroadcast: vi.fn(),
}))

type SessionStatus = 'loading' | 'anonymous' | 'authed'
let sessionStatus: SessionStatus = 'authed'
vi.mock('../store/session', () => ({
  useSession: Object.assign(
    (selector: (state: { status: SessionStatus }) => unknown) => selector({ status: sessionStatus }),
    { getState: () => ({ status: sessionStatus }) },
  ),
}))

import { api } from './api'
import { publishBroadcast } from './db'
import { initI18n } from './i18n'
import { useUi } from '../store/ui'
import { captureFromClipboard, extractUrl, offerClipboardCapture, resetClipboardOfferState } from './capture'

const captureUrl = vi.mocked(api.capture.url)

function stubClipboard(readText: () => Promise<string>): void {
  Object.defineProperty(navigator, 'clipboard', { value: { readText }, configurable: true })
}

function lastToast() {
  const toasts = useUi.getState().toasts
  return toasts[toasts.length - 1]
}

beforeEach(async () => {
  vi.clearAllMocks()
  sessionStatus = 'authed'
  resetClipboardOfferState()
  await initI18n()
})

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard')
  useUi.setState({ toasts: [] })
})

describe('extractUrl', () => {
  it('returns a bare URL unchanged', () => {
    expect(extractUrl('https://example.com/p/abc?x=1')).toBe('https://example.com/p/abc?x=1')
  })

  it('pulls the first URL out of prose and trims trailing punctuation', () => {
    expect(extractUrl('Check this out: https://example.com/a, please.')).toBe('https://example.com/a')
  })

  it('keeps balanced parentheses in wiki-style URLs', () => {
    expect(extractUrl('(see https://en.wikipedia.org/wiki/Foo_(bar))')).toBe(
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    )
  })

  it('returns null when the clipboard has no link', () => {
    expect(extractUrl('just some thoughts')).toBeNull()
    expect(extractUrl('')).toBeNull()
    expect(extractUrl(null)).toBeNull()
  })
})

describe('captureFromClipboard', () => {
  it('warns and skips the API when the clipboard has no URL', async () => {
    stubClipboard(() => Promise.resolve('plain text only'))
    const outcome = await captureFromClipboard()
    expect(outcome.status).toBe('no-url')
    expect(captureUrl).not.toHaveBeenCalled()
    expect(lastToast()?.tone).toBe('warning')
  })

  it('warns when the clipboard is unreadable', async () => {
    stubClipboard(() => Promise.reject(new Error('denied')))
    const outcome = await captureFromClipboard()
    expect(outcome.status).toBe('no-clipboard')
    expect(captureUrl).not.toHaveBeenCalled()
    expect(lastToast()?.tone).toBe('warning')
  })

  it('captures the URL, broadcasts a local write, and reports success', async () => {
    stubClipboard(() => Promise.resolve('https://example.com/post/1'))
    captureUrl.mockResolvedValue({
      ok: true,
      note: { id: 'note-1', title: 'Example', url: 'https://app.example.com/n/note-1', rev: 1, folder_id: null },
    })
    const outcome = await captureFromClipboard()
    expect(captureUrl).toHaveBeenCalledWith({ url: 'https://example.com/post/1' })
    expect(publishBroadcast).toHaveBeenCalledWith({ type: 'local-write', clientId: 'test-client' })
    expect(outcome.status).toBe('captured')
    expect(outcome.noteId).toBe('note-1')
    expect(outcome.noteTitle).toBe('Example')
    expect(lastToast()?.tone).toBe('success')
    expect(lastToast()?.action?.label).toBeTruthy()
  })

  it('reports failures as a danger toast', async () => {
    stubClipboard(() => Promise.resolve('https://example.com/x'))
    captureUrl.mockRejectedValue(new Error('MCP writes are disabled'))
    const outcome = await captureFromClipboard()
    expect(outcome.status).toBe('failed')
    expect(lastToast()?.tone).toBe('danger')
  })
})

describe('offerClipboardCapture', () => {
  it('shows a tap-to-capture toast with an action when authed', () => {
    expect(offerClipboardCapture(10_000)).toBe(true)
    const toast = lastToast()
    expect(toast?.tone).toBe('default')
    expect(toast?.action?.label).toBeTruthy()
  })

  it('stays quiet for anonymous visitors', () => {
    sessionStatus = 'anonymous'
    expect(offerClipboardCapture(10_000)).toBe(false)
    expect(useUi.getState().toasts).toHaveLength(0)
  })

  it('does not re-offer within the minimum gap', () => {
    expect(offerClipboardCapture(10_000)).toBe(true)
    expect(offerClipboardCapture(30_000)).toBe(false)
    expect(useUi.getState().toasts).toHaveLength(1)
    expect(offerClipboardCapture(100_000)).toBe(true)
    expect(useUi.getState().toasts).toHaveLength(2)
  })

  it('backs off for a while after any capture attempt', async () => {
    stubClipboard(() => Promise.resolve('plain text'))
    await captureFromClipboard()
    expect(offerClipboardCapture(Date.now() + 60_000)).toBe(false)
    expect(offerClipboardCapture(Date.now() + 6 * 60_000)).toBe(true)
  })
})
