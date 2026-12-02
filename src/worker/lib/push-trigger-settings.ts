import type { PushTriggers, WorkoutReminderSettings } from '@shared/types'
import { getMeta, setMeta } from '../db/metadata'
import { isSlotDue, parseSlotTime, weekdayOfDay } from './kst-time'

/**
 * CKCZ-29: per-member push trigger switches. Stored as one JSON meta row per
 * user (same pattern as the CKCZ-28 vocab schedule), so triggers are isolated
 * between members and never touch the shared settings payload.
 */

export const PUSH_TRIGGERS_META_PREFIX = 'push-triggers:'
export const PUSH_TRIGGER_SENT_META_PREFIX = 'push-triggers-sent:'

export const WORKOUT_DEFAULT_TIME = '07:30'

/** A workout slot counts as due for this long after its configured time. */
export const WORKOUT_WINDOW_MINUTES = 60

export function defaultPushTriggers(): PushTriggers {
  return {
    distill: true,
    lint: true,
    workout: { enabled: false, days: [], time: WORKOUT_DEFAULT_TIME },
  }
}

export function normalizeWorkoutDays(raw: unknown): number[] {
  if (!Array.isArray(raw)) return []
  const days = new Set<number>()
  for (const value of raw) {
    const day = typeof value === 'number' ? value : Number.parseInt(String(value), 10)
    if (Number.isInteger(day) && day >= 0 && day <= 6) days.add(day)
  }
  return [...days].sort((a, b) => a - b)
}

export function normalizeWorkoutReminder(raw: unknown): WorkoutReminderSettings {
  const defaults = defaultPushTriggers().workout
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults
  const record = raw as Record<string, unknown>
  return {
    enabled: typeof record.enabled === 'boolean' ? record.enabled : false,
    days: normalizeWorkoutDays(record.days),
    time: parseSlotTime(record.time) != null ? (record.time as string).trim() : defaults.time,
  }
}

export function normalizePushTriggers(raw: unknown): PushTriggers {
  const defaults = defaultPushTriggers()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults
  const record = raw as Record<string, unknown>
  return {
    distill: typeof record.distill === 'boolean' ? record.distill : defaults.distill,
    lint: typeof record.lint === 'boolean' ? record.lint : defaults.lint,
    workout: normalizeWorkoutReminder(record.workout),
  }
}

export function pushTriggersKey(userId: string): string {
  return `${PUSH_TRIGGERS_META_PREFIX}${userId}`
}

export function workoutSentKey(userId: string, day: string): string {
  return `${PUSH_TRIGGER_SENT_META_PREFIX}${userId}:workout:${day}`
}

export async function getPushTriggers(db: D1Database, userId: string): Promise<PushTriggers> {
  const raw = await getMeta(db, pushTriggersKey(userId))
  if (!raw) return defaultPushTriggers()
  try {
    return normalizePushTriggers(JSON.parse(raw))
  } catch {
    return defaultPushTriggers()
  }
}

export async function putPushTriggers(db: D1Database, userId: string, triggers: PushTriggers): Promise<void> {
  await setMeta(db, pushTriggersKey(userId), JSON.stringify(triggers))
}

/** True when the workout reminder should fire for this KST day/minute. */
export function isWorkoutDue(workout: WorkoutReminderSettings, day: string, nowMinutes: number): boolean {
  if (!workout.enabled || workout.days.length === 0) return false
  const weekday = weekdayOfDay(day)
  if (!workout.days.includes(weekday)) return false
  const slot = parseSlotTime(workout.time)
  if (slot == null) return false
  return isSlotDue(nowMinutes, slot, WORKOUT_WINDOW_MINUTES)
}
