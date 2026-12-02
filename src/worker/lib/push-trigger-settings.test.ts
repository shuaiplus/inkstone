import { describe, expect, it } from 'vitest'
import {
  defaultPushTriggers,
  isWorkoutDue,
  normalizePushTriggers,
  normalizeWorkoutDays,
  WORKOUT_DEFAULT_TIME,
} from './push-trigger-settings'
import { weekdayOfDay } from './kst-time'

describe('normalizePushTriggers (CKCZ-29)', () => {
  it('defaults to distill/lint on and workout off', () => {
    expect(defaultPushTriggers()).toEqual({
      distill: true,
      lint: true,
      workout: { enabled: false, days: [], time: WORKOUT_DEFAULT_TIME },
    })
  })

  it('falls back to defaults for garbage input', () => {
    for (const raw of [null, undefined, 42, 'nope', []]) {
      expect(normalizePushTriggers(raw)).toEqual(defaultPushTriggers())
    }
  })

  it('keeps explicit false switches', () => {
    const triggers = normalizePushTriggers({ distill: false, lint: false })
    expect(triggers.distill).toBe(false)
    expect(triggers.lint).toBe(false)
  })

  it('normalizes workout days and time', () => {
    const triggers = normalizePushTriggers({
      workout: { enabled: true, days: [5, 1, 1, 9, -1, '3', 'x'], time: ' 06:45 ' },
    })
    expect(triggers.workout).toEqual({ enabled: true, days: [1, 3, 5], time: '06:45' })
  })

  it('falls back to defaults for a malformed time but keeps the toggle', () => {
    const triggers = normalizePushTriggers({
      workout: { enabled: true, days: 'every day', time: '25:00' },
    })
    expect(triggers.workout).toEqual({ enabled: true, days: [], time: WORKOUT_DEFAULT_TIME })
  })
})

describe('normalizeWorkoutDays', () => {
  it('dedupes, sorts, and drops out-of-range days', () => {
    expect(normalizeWorkoutDays([3, 0, 3, 7, -2, 6])).toEqual([0, 3, 6])
    expect(normalizeWorkoutDays([])).toEqual([])
    expect(normalizeWorkoutDays(undefined)).toEqual([])
  })
})

describe('isWorkoutDue', () => {
  const monday = '2026-12-07'

  it('matches weekday and send window', () => {
    expect(weekdayOfDay(monday)).toBe(1)
    const workout = { enabled: true, days: [1, 3], time: '07:30' }
    expect(isWorkoutDue(workout, monday, 7 * 60 + 30)).toBe(true)
    expect(isWorkoutDue(workout, monday, 8 * 60 + 29)).toBe(true)
    expect(isWorkoutDue(workout, monday, 8 * 60 + 30)).toBe(false)
    expect(isWorkoutDue(workout, monday, 7 * 60 + 29)).toBe(false)
  })

  it('skips disabled, wrong-day, and empty configurations', () => {
    expect(isWorkoutDue({ enabled: false, days: [1], time: '07:30' }, monday, 7 * 60 + 30)).toBe(false)
    expect(isWorkoutDue({ enabled: true, days: [2], time: '07:30' }, monday, 7 * 60 + 30)).toBe(false)
    expect(isWorkoutDue({ enabled: true, days: [], time: '07:30' }, monday, 7 * 60 + 30)).toBe(false)
  })
})
