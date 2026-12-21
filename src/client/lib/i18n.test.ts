import { beforeEach, expect, it, vi } from 'vitest'
import { VI_VN_MESSAGES } from '@shared/locales/vi-VN'

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
})

it('uses Vietnamese on first load when the browser prefers it', async () => {
  const language = vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('vi')
  try {
    const { getLocale, initI18n, t } = await import('./i18n')
    await initI18n()
    expect(getLocale()).toBe('vi-VN')
    expect(document.documentElement.lang).toBe('vi-VN')
    expect(t('drawing.new_note')).toBe(VI_VN_MESSAGES['drawing.new_note'])
    expect(t('share.expires_value0', { value0: '12:00' })).not.toContain('{value0}')
  } finally {
    language.mockRestore()
  }
})

it('retains the latest language choice while a locale is being loaded', async () => {
  localStorage.setItem('inkstone-locale', 'en-US')
  const { getLocale, initI18n, setLocaleAsync } = await import('./i18n')
  await initI18n()
  await Promise.all([setLocaleAsync('vi-VN'), setLocaleAsync('en-US')])
  expect(getLocale()).toBe('en-US')
  expect(localStorage.getItem('inkstone-locale')).toBe('en-US')
  await setLocaleAsync('vi-VN')
  expect(getLocale()).toBe('vi-VN')
  expect(localStorage.getItem('inkstone-locale')).toBe('vi-VN')
})
