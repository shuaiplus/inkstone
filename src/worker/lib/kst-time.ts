/**
 * Small KST clock helpers shared by the scheduled push jobs (vocab, workout).
 * Korea has no DST, so a fixed +9h offset is exact.
 */

/** Current time in KST as a calendar day plus minutes since midnight. */
export function toKstDayAndMinutes(now: Date): { day: string; minutes: number } {
  const kst = new Date(now.getTime() + 9 * 3_600_000)
  return {
    day: kst.toISOString().slice(0, 10),
    minutes: kst.getUTCHours() * 60 + kst.getUTCMinutes(),
  }
}

/** Parses `HH:MM` into minutes since midnight; null when malformed. */
export function parseSlotTime(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim())
  if (!match) return null
  return Number.parseInt(match[1]!, 10) * 60 + Number.parseInt(match[2]!, 10)
}

/** True while inside the send window after a slot's configured time. */
export function isSlotDue(nowMinutes: number, slotMinutes: number, windowMinutes = 60): boolean {
  const elapsed = nowMinutes - slotMinutes
  return elapsed >= 0 && elapsed < windowMinutes
}

/** Weekday for a `YYYY-MM-DD` calendar day, 0 = Sunday; -1 when unparseable. */
export function weekdayOfDay(day: string): number {
  const parsed = Date.parse(`${day}T00:00:00Z`)
  if (!Number.isFinite(parsed)) return -1
  return new Date(parsed).getUTCDay()
}
