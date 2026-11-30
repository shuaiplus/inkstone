/** CKCZ-83: one-tap clipboard capture for the web app (session auth, no API key setup). */
import { useEffect } from 'react'
import { api, CLIENT_ID } from './api'
import { publishBroadcast } from './db'
import { t } from './i18n'
import { useSession } from '../store/session'
import { useNotes } from '../store/notes'
import { useUi } from '../store/ui'

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/i

export type ClipboardCaptureStatus = 'captured' | 'no-clipboard' | 'no-url' | 'failed'

export interface ClipboardCaptureOutcome {
  status: ClipboardCaptureStatus
  noteId?: string
  noteTitle?: string
}

/**
 * Extracts the first http(s) URL from arbitrary clipboard text, trimming the
 * trailing punctuation prose picks up. A closing parenthesis is only dropped
 * when unbalanced, so wiki URLs like /wiki/Foo_(bar) survive.
 */
export function extractUrl(text: string | null | undefined): string | null {
  if (!text) return null
  const match = URL_PATTERN.exec(text)
  if (!match?.[0]) return null
  let url = match[0]
  let end = url.length
  while (end > 0 && '.,;:!?'.includes(url[end - 1]!)) end--
  if (url[end - 1] === ')') {
    const opens = (url.slice(0, end).match(/\(/g) ?? []).length
    const closes = (url.slice(0, end).match(/\)/g) ?? []).length
    if (closes > opens) end--
  }
  url = url.slice(0, end)
  return url.length > 'https://'.length ? url : null
}

/**
 * Reads the clipboard, captures the first URL through the same server
 * pipeline the iOS shortcut uses (jina enrichment, MCP write gate), and
 * reports the result as a toast. Never throws - UI callers only need to
 * clear their busy state.
 */
export async function captureFromClipboard(): Promise<ClipboardCaptureOutcome> {
  lastAttemptAt = Date.now()
  let text: string | null
  try {
    text = await navigator.clipboard.readText()
  } catch {
    useUi.getState().toast({
      title: t('capture.clipboard_unavailable'),
      description: t('capture.clipboard_unavailable_hint'),
      tone: 'warning',
    })
    return { status: 'no-clipboard' }
  }

  const url = extractUrl(text)
  if (!url) {
    useUi.getState().toast({ title: t('capture.no_link_in_clipboard'), tone: 'warning' })
    return { status: 'no-url' }
  }

  try {
    const result = await api.capture.url({ url })
    publishBroadcast({ type: 'local-write', clientId: CLIENT_ID })
    const note = result.note
    useUi.getState().toast({
      title: t('capture.captured'),
      description: note.title,
      tone: 'success',
      action: { label: t('capture.open'), run: () => void openCapturedNote(note.id) },
    })
    return { status: 'captured', noteId: note.id, noteTitle: note.title }
  } catch (error) {
    useUi.getState().toast({
      title: t('capture.capture_failed'),
      description: error instanceof Error && error.message ? error.message : undefined,
      tone: 'danger',
    })
    return { status: 'failed' }
  }
}

/** Best-effort: sync pull first, then open - the fresh note is not in the store yet. */
async function openCapturedNote(noteId: string): Promise<void> {
  try {
    await useNotes.getState().pull({ force: true })
  } catch {
    // A later sync will surface the note; opening stays optional.
  }
  if (useNotes.getState().notes[noteId]) {
    await useNotes.getState().openNote(noteId, { revealOnMobile: true })
  }
}

const OFFER_STARTUP_DELAY_MS = 1_200
const OFFER_MIN_GAP_MS = 90_000
const OFFER_MIN_HIDDEN_MS = 5_000
const OFFER_SUPPRESS_AFTER_ATTEMPT_MS = 5 * 60_000
const OFFER_TOAST_DURATION_MS = 10_000

let lastOfferAt = 0
let lastAttemptAt = 0

/** Test seam: clears the time-based offer dedupe state. */
export function resetClipboardOfferState(): void {
  lastOfferAt = 0
  lastAttemptAt = 0
}

// iOS Safari rejects clipboard reads without a user gesture, so app entry cannot
// check the clipboard silently; the app offers a tap-to-capture toast instead
// and dedupes offers by time.
export function offerClipboardCapture(now = Date.now()): boolean {
  if (useSession.getState().status !== 'authed') return false
  if (lastAttemptAt > 0 && now - lastAttemptAt < OFFER_SUPPRESS_AFTER_ATTEMPT_MS) return false
  if (lastOfferAt > 0 && now - lastOfferAt < OFFER_MIN_GAP_MS) return false
  lastOfferAt = now
  useUi.getState().toast({
    title: t('capture.offer_title'),
    description: t('capture.offer_description'),
    tone: 'default',
    duration: OFFER_TOAST_DURATION_MS,
    action: { label: t('capture.offer_action'), run: () => void captureFromClipboard() },
  })
  return true
}

/** Offers capture on app entry and on refocus after the tab was backgrounded. */
export function useClipboardCaptureOffers(): void {
  const status = useSession((s) => s.status)
  useEffect(() => {
    if (status !== 'authed') return
    const startup = window.setTimeout(() => offerClipboardCapture(), OFFER_STARTUP_DELAY_MS)
    let hiddenAt = 0
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now()
        return
      }
      const wasHiddenLongEnough = hiddenAt > 0 && Date.now() - hiddenAt >= OFFER_MIN_HIDDEN_MS
      hiddenAt = 0
      if (wasHiddenLongEnough) offerClipboardCapture()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearTimeout(startup)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [status])
}
