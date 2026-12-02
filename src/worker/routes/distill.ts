import { Hono } from 'hono'
import type { AppBindings, Env } from '../env'
import { ApiError } from '../lib/errors'
import { newId } from '../lib/id'
import { JSON_BODY_LIMITS, readJson } from '../lib/request'
import { enqueueNoteIndex } from '../mcp/ai-search'
import { getMcpPreferences } from '../mcp/settings'
import { editMcpNote, type McpWriteContext } from '../mcp/writes'
import { getMeta, setMeta } from '../db/metadata'
import { hasChatProvider, runChatModel } from '../lib/ai-chat'
import { getAiBudgetStatus, tryConsumeAiBudgetCall } from '../lib/ai-budget'
import { buildTrimmedStub, cleanYoutubeBody, extractUrlSource, isYouTubeCapture } from '../lib/youtube-clean'
import { DATABASE_STATE_KEY } from '../db/schema'
import { resolveCaptureUserId } from './capture'
import { notifyDistillComplete } from './push'
import { getPushTriggers } from '../lib/push-trigger-settings'

export const distillRoutes = new Hono<AppBindings>()

const DISTILL_MARKER = '> status: distilled'
const REFRESH_MARKER = '> refresh: v3'
const DISTILL_SOURCE_MARKER = 'Markdown Content:'
const DISTILL_BODY_CHARS = 12000
const DISTILL_MIN_BODY_CHARS = 400
const CRON_DAILY_META_KEY = 'distill:last_cron_day'

export interface DistillResult {
  ok: boolean
  note_id: string
  title: string
  model?: string
  bytes?: number
  error?: string
  reason?: string
}

interface DistillCandidateRow {
  id: string
  title: string
  content: string
  rev: number
}

// Manual shortcut-friendly endpoint: resolves the same way as /api/capture
// (session cookie or Bearer ink_ token) so the Shortcut can trigger a distill.
distillRoutes.post('/', async (c) => {
  const userId = await resolveCaptureUserId(c)
  if (!userId) throw ApiError.unauthenticated()

  const preferences = await getMcpPreferences(c.env.DB, userId)
  if (!preferences.writeEnabled) throw ApiError.forbidden('MCP writes are disabled in Inkstone settings')
  if (!hasChatProvider(c.env)) throw new ApiError(503, 'server_misconfigured', 'No AI chat provider is configured on this deployment')

  const body = await readJson<{
    note_id?: string
    limit?: number
    folder_id?: string | null
    dry_run?: boolean
    refresh?: boolean
  }>(c, JSON_BODY_LIMITS.note)

  const { ftsEnabled } = c.get('database')
  const db = c.env.DB
  const writer = { env: c.env, userId, ftsEnabled, executionCtx: c.executionCtx as ExecutionContext }

  if (body.dry_run) {
    const candidates = await selectDistillCandidates(db, userId, body)
    return c.json({ ok: true, dryRun: true, processed: 0, candidates })
  }

  if (typeof body.note_id === 'string' && body.note_id) {
    const row = await db.prepare(
      `SELECT id, title, content, rev FROM notes WHERE id = ?1 AND user_id = ?2 AND deleted_at IS NULL`,
    ).bind(body.note_id, userId).first<DistillCandidateRow>()
    if (!row) throw ApiError.notFound('Note not found')
    const gate = gateCandidate(row, body.refresh)
    if (gate) throw ApiError.badRequest(gate)
    const result = await distillOne(writer, row, body.refresh)
    return c.json({ ok: result.ok, processed: result.ok ? 1 : 0, results: [result] })
  }

  const limit = Math.min(10, Math.max(1, Math.trunc(body.limit ?? 1)))
  const rows = await selectDistillRows(db, userId, { ...body, limit })
  const results: DistillResult[] = []
  let processed = 0
  for (const row of rows) {
    if (processed >= limit) break
    const result = await distillOne(writer, row, body.refresh)
    results.push(result)
    if (result.ok) {
      processed++
    }
  }
  return c.json({ ok: results.some((r) => r.ok), processed, results })
})

/**
 * Cron entry: distill a small, daily-capped batch of captured notes so the
 * free-tier neuron budget isn't exhausted by expensive generation calls.
 * Only processes once per UTC day; the manual route is uncapped.
 */
export async function drainDistillQueue(
  env: Env,
  executionCtx: ExecutionContext,
  max: number,
): Promise<{ processed: number; limited: boolean }> {
  if (!hasChatProvider(env)) return { processed: 0, limited: false }
  const budget = Math.max(0, Math.trunc(max))
  if (!Number.isFinite(budget) || budget === 0) return { processed: 0, limited: false }

  const today = new Date().toISOString().slice(0, 10)
  if ((await getMeta(env.DB, CRON_DAILY_META_KEY)) === today) return { processed: 0, limited: true }

  let ftsEnabled = false
  try {
    const raw = await getMeta(env.DB, DATABASE_STATE_KEY)
    if (raw) ftsEnabled = (JSON.parse(raw) as { ftsEnabled?: boolean })?.ftsEnabled === true
  } catch {
    ftsEnabled = false
  }

  const { results: users } = await env.DB.prepare(
    `SELECT DISTINCT user_id FROM notes
      WHERE deleted_at IS NULL AND length(content) > 800 AND instr(content, ?1) = 0
        AND instr(content, ?2) > 0`,
  ).bind(DISTILL_MARKER, DISTILL_SOURCE_MARKER).all<{ user_id: string }>()

  let processed = 0
  for (const { user_id } of users) {
    if (processed >= budget) break
    const context: McpWriteContext = { env, userId: user_id, ftsEnabled, executionCtx }
    const batch = await drainUserDistills(context, budget - processed)
    processed += batch.processed
    if (batch.distilled > 0) {
      try {
        if ((await getPushTriggers(env.DB, user_id)).distill) {
          await notifyDistillComplete(env.DB, env, user_id, batch.distilled, batch.lastNote)
        }
      } catch (error) {
        console.warn(`[distill] push notify failed for ${user_id}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  await setMeta(env.DB, CRON_DAILY_META_KEY, today)
  return { processed, limited: false }
}

async function drainUserDistills(
  context: McpWriteContext,
  max: number,
): Promise<{ processed: number; distilled: number; lastNote: { id: string; title: string } | null }> {
  // Per-user daily AI budget: an over-budget member is skipped here so their
  // rows never starve the shared neuron pool; other users still distill.
  const status = await getAiBudgetStatus(context.env.DB, context.userId)
  if (status.exceeded) {
    console.warn(`[distill] ai budget exceeded for ${context.userId} (${status.used}/${status.cap} calls today) — skipping`)
    return { processed: 0, distilled: 0, lastNote: null }
  }
  const { results } = await context.env.DB.prepare(
    `SELECT id, title, content, rev FROM notes
      WHERE user_id = ?1 AND deleted_at IS NULL
        AND length(content) > 800 AND instr(content, ?2) = 0
        AND instr(content, ?3) > 0
      ORDER BY created_at ASC LIMIT ?4`,
  ).bind(context.userId, DISTILL_MARKER, DISTILL_SOURCE_MARKER, max).all<DistillCandidateRow>()
  let done = 0
  let distilled = 0
  let lastNote: { id: string; title: string } | null = null
  for (const row of results) {
    try {
      const result = await distillOne(context, row)
      if (result) {
        done++
        if (result.ok) {
          distilled++
          lastNote = { id: result.note_id, title: result.title }
        }
      }
    } catch (error) {
      console.warn('[distill] drain paused:', error instanceof Error ? error.message : error)
      break
    }
  }
  return { processed: done, distilled, lastNote }
}

async function selectDistillRows(
  db: D1Database,
  userId: string,
  opts: { limit?: number; folder_id?: string | null; refresh?: boolean },
): Promise<DistillCandidateRow[]> {
  const limit = Math.min(50, Math.max(1, Math.trunc(opts.limit ?? 10)))
  const where = [
    'user_id = ?1',
    'deleted_at IS NULL',
    'length(content) > 400',
    'instr(content, ?4) > 0',
  ]
  const binds: Array<string | number> = [userId, DISTILL_MARKER, limit * 3, DISTILL_SOURCE_MARKER]
  if (opts.refresh) {
    // Refresh targets already-distilled notes that have not been refreshed yet.
    where.push('instr(content, ?5) > 0', 'instr(content, ?6) = 0')
    binds.push(DISTILL_MARKER, REFRESH_MARKER)
  } else {
    where.push('instr(content, ?5) = 0')
    binds.push(DISTILL_MARKER)
  }
  if (opts.folder_id != null) {
    where.push(`folder_id = ?${binds.length + 1}`)
    binds.push(opts.folder_id)
  }
  binds.push(limit * 3)
  const sql = `SELECT id, title, content, rev FROM notes
    WHERE ${where.join(' AND ')} ORDER BY created_at ASC LIMIT ?${binds.length}`
  const { results } = await db.prepare(sql).bind(...binds).all<DistillCandidateRow>()
  const out: DistillCandidateRow[] = []
  for (const row of results) {
    if (gateCandidate(row, opts.refresh)) continue
    out.push(row)
    if (out.length >= limit) break
  }
  return out
}

async function selectDistillCandidates(
  db: D1Database,
  userId: string,
  opts: { limit?: number; folder_id?: string | null },
): Promise<{ note_id: string; title: string; rev: number; excerpt: string; length: number }[]> {
  const rows = await selectDistillRows(db, userId, opts)
  return rows.map((row) => {
    const body = extractDistillBody(row.content)
    return {
      note_id: row.id,
      title: row.title,
      rev: row.rev,
      excerpt: body.slice(0, 140),
      length: body.length,
    }
  })
}

// Returns a human-readable reason when a note must NOT be distilled, else null.
function gateCandidate(row: DistillCandidateRow, refresh = false): string | null {
  const content = row.content ?? ''
  if (content.length <= 800) return 'note content is too short to distill'
  if (content.includes(DISTILL_MARKER)) return refresh ? null : 'note is already distilled'
  if (!content.includes(DISTILL_SOURCE_MARKER)) return 'note is not a raw capture (no Markdown Content source)'
  const body = extractDistillBody(content)
  if (body.length < DISTILL_MIN_BODY_CHARS) return 'captured body is too short to distill'
  if (looksLikeBrokenBody(body)) return 'captured body looks broken (re-capture first)'
  return null
}

async function distillOne(
  context: McpWriteContext,
  row: DistillCandidateRow,
  refresh = false,
): Promise<DistillResult> {
  const gate = gateCandidate(row, refresh)
  if (gate) return { ok: false, note_id: row.id, title: row.title, reason: gate }
  if (!hasChatProvider(context.env)) return { ok: false, note_id: row.id, title: row.title, error: 'No AI chat provider is configured' }

  const rawBody = extractDistillBody(row.content)
  // YouTube page dumps are ~90% sidebar/comments/shopping boilerplate.
  // Clean before distill so unrelated videos and products don't leak in.
  const youtube = isYouTubeCapture(row.title, row.content)
  const body = (youtube ? cleanYoutubeBody(rawBody) : rawBody).slice(0, DISTILL_BODY_CHARS)
  const system = [
    'You are a knowledge-base curator. Turn raw captured web/podcast/paper content into a concise, self-contained wiki entry in Korean.',
    'Rules:',
    '- Output Markdown only. Never wrap the output in code fences.',
    '- Start with a one-line `> TL;DR:` blockquote that captures the core idea in Korean.',
    '- Then a `## 핵심 요점` section with 4-8 dense bullet points (Korean).',
    '- Then a `## 태그` section listing a comma-separated `#tag` list on one line. Tags must be in lowercase English (e.g. #ai, #agents, #semantic-layer); never use Korean or uppercase tags.',
    '- Then a `## 메모` section with 1-3 short sentences on why this matters or how to use it.',
    '- In the 핵심 요점 or 메모 text, link related concepts using Obsidian-style `[[...]]` wiki links (e.g. `[[semantic layer]]`, `[[LLM-as-a-Judge]]`). Use the canonical English term or the key concept name; link only concepts a reader might search for, 2-5 links max. Do not invent links; only link concepts that genuinely appear in the source.',
    '- Be factual. Do not invent details that are not in the source. Keep it under ~800 Korean characters total.',
  ].join('\n')
  const user = `제목: ${row.title}\n\n본문:\n${body}`

  // Reserve one AI call from this user's daily budget before hitting the
  // shared Workers AI pool; over-budget users skip without failing others.
  const budget = await tryConsumeAiBudgetCall(context.env.DB, context.userId, 'distill')
  if (!budget.allowed) {
    return { ok: false, note_id: row.id, title: row.title, reason: `ai budget exceeded (daily cap ${budget.cap})` }
  }

  const markdown = await runChatModel(context.env, { system, user }, 'distill')
  if (!markdown) {
    console.warn(`[distill] all models failed for ${row.id}`)
    return { ok: false, note_id: row.id, title: row.title, error: 'all distill models failed' }
  }

  const hasWikiSection = /^##\s+Wiki\s*$/mi.test(row.content)
  const sectionBody = `> status: distilled\n${refresh ? '> refresh: v3\n' : ''}\n${markdown.trim()}`
  const section = `## Wiki\n\n${sectionBody}\n\n---\n`
  try {
    const note = await editMcpNote(context, {
      operationId: newId(),
      noteId: row.id,
      expectedRev: row.rev,
      operation: hasWikiSection ? 'replace' : 'prepend',
      oldText: hasWikiSection ? distillOldBlock(row.content) : undefined,
      text: section,
    })
    // YouTube notes: swap the multi-KB page dump for a compact stub so the
    // note stays attributable without keeping sidebar/comments/shopping junk.
    // First distill only — refresh targets already carry a trimmed (or stub) body.
    if (!refresh && youtube && row.content.includes(DISTILL_SOURCE_MARKER)) {
      try {
        await editMcpNote(context, {
          operationId: newId(),
          noteId: row.id,
          expectedRev: note.rev,
          operation: 'replace',
          oldText: row.content,
          text: buildTrimmedStub(row.title, extractUrlSource(row.content), rawBody.length),
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.warn(`[distill] raw trim failed for ${row.id}: ${message}`)
      }
    }
    await enqueueNoteIndex(context.env.DB, context.userId, row.id, 'embed')
    return { ok: true, note_id: row.id, title: row.title, bytes: note.content.length }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[distill] write failed for ${row.id}: ${message}`)
    return { ok: false, note_id: row.id, title: row.title, error: message }
  }
}

function extractDistillBody(content: string): string {
  const idx = content.indexOf(DISTILL_SOURCE_MARKER)
  return (idx >= 0 ? content.slice(idx + DISTILL_SOURCE_MARKER.length) : content).trim()
}

/**
 * Returns the exact text of an existing distilled `## Wiki` block — from the
 * heading through the `---` separator that precedes the raw capture. Used with
 * the `replace` operation instead of `replace_section`, which only truncates at
 * the next same-level heading (`## 핵심 요점`) and would leave stale distill
 * bodies behind. Returns undefined when no such block exists.
 */
function distillOldBlock(content: string): string | undefined {
  const heading = /^##\s+Wiki\s*$/m.exec(content)
  if (!heading) return undefined
  const start = heading.index
  const rest = content.slice(start)
  const sepMatch = /^[\t ]*---[\t ]*(?:\r?\n|$)/m.exec(rest)
  if (!sepMatch) return undefined
  return rest.slice(0, sepMatch.index + sepMatch[0].length)
}

const BROKEN_BODY_PATTERNS = [
  /^Report GitHub Issue/i,
  /^Error:/i,
  /^Application error/i,
  /^Warning: Target URL returned error/i,
]

function looksLikeBrokenBody(body: string): boolean {
  const first = body.split('\n').find((l) => l.trim())?.trim() ?? ''
  if (!first) return true
  if (first.endsWith('.svg')) return true
  // YouTube/Google bot-wall pages captured instead of the video.
  if (/unusual traffic from your computer network|sign in to confirm you.?re not a bot/i.test(body.slice(0, 2000))) {
    return true
  }
  return BROKEN_BODY_PATTERNS.some((re) => re.test(first))
}