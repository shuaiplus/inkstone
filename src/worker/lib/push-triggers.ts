import type { Env } from '../env'
import { getMeta, setMeta } from '../db/metadata'
import { sendPushToUser } from '../routes/push'
import { toKstDayAndMinutes } from './kst-time'
import { getPushTriggers, isWorkoutDue, workoutSentKey } from './push-trigger-settings'

/**
 * CKCZ-29: weekly workout-plan reminder. Runs on every scheduled tick and
 * fires once per KST day for members whose workout days/time are due. The
 * per-day sent marker keeps the two crons from double-sending.
 */

export interface WorkoutReminderRun {
  sent: number
  users: number
}

export async function runWorkoutReminders(env: Env, now: Date = new Date()): Promise<WorkoutReminderRun> {
  const outcome: WorkoutReminderRun = { sent: 0, users: 0 }
  try {
    if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return outcome
    const kst = toKstDayAndMinutes(now)
    const { results } = await env.DB.prepare(
      `SELECT DISTINCT user_id FROM push_subscriptions`,
    ).all<{ user_id: string }>()

    for (const { user_id } of results) {
      try {
        const triggers = await getPushTriggers(env.DB, user_id)
        if (!isWorkoutDue(triggers.workout, kst.day, kst.minutes)) continue
        const sentKey = workoutSentKey(user_id, kst.day)
        if ((await getMeta(env.DB, sentKey)) === '1') continue

        const delivery = await sendPushToUser(env.DB, env, user_id, {
          title: '운동 리마인더',
          body: '오늘은 운동 계획일이에요. 가볍게라도 몸을 움직여볼까요?',
          url: '/',
        })
        if (delivery.sent > 0) {
          await setMeta(env.DB, sentKey, '1')
          outcome.sent += delivery.sent
          outcome.users++
        }
      } catch (error) {
        console.warn(`[push-triggers] workout reminder for ${user_id} failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return outcome
  } catch (error) {
    console.warn(`[push-triggers] workout run failed: ${error instanceof Error ? error.message : String(error)}`)
    return outcome
  }
}
