import { expect, it } from 'vitest'
import { mergeSettings, mergeSettingsPatch } from './constants'
import { isAppLocale, resolveAppLocale } from './locale'
import { VI_VN_MESSAGES } from './locales/vi-VN'
import { welcomeNoteTemplates } from './welcome-notes'

it('normalizes Vietnamese, Chinese, and English browser tags', () => {
  expect(resolveAppLocale(' VI-vn,vi;q=0.9,en;q=0.8')).toBe('vi-VN')
  expect(resolveAppLocale('vi')).toBe('vi-VN')
  expect(resolveAppLocale('zh-SG')).toBe('zh-CN')
  expect(resolveAppLocale('en-GB')).toBe('en-US')
  expect(resolveAppLocale('vietnamese')).toBe('en-US')
  expect(resolveAppLocale(undefined, 'zh-CN')).toBe('zh-CN')
  expect(isAppLocale('vi-VN')).toBe(true)
})

it('preserves Vietnamese when applying or loading appearance preferences', () => {
  const updated = mergeSettingsPatch(mergeSettings({}), { appearance: { language: 'vi-VN' } })
  expect(updated.appearance.language).toBe('vi-VN')
  expect(mergeSettings(JSON.parse(JSON.stringify(updated))).appearance.language).toBe('vi-VN')
})

it('seeds Vietnamese and English notes for Vietnamese accounts without changing other defaults', () => {
  const vietnamese = welcomeNoteTemplates('vi-VN')
  expect(vietnamese.map(({ locale }) => locale)).toEqual(['vi-VN', 'en-US'])
  expect(vietnamese[0]?.content).toBe(VI_VN_MESSAGES['seed.welcome_note'])
  expect(welcomeNoteTemplates('zh-CN').map(({ locale }) => locale)).toEqual(['zh-CN', 'en-US'])
  expect(welcomeNoteTemplates('en-US').map(({ locale }) => locale)).toEqual(['en-US', 'zh-CN'])
})
