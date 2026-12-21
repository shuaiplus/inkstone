import type { AppLocale } from './types'

export const APP_LOCALES = ['zh-CN', 'en-US', 'vi-VN'] as const satisfies readonly AppLocale[]

export function isAppLocale(value: unknown): value is AppLocale {
  return APP_LOCALES.some((locale) => locale === value)
}

export function resolveAppLocale(value: unknown, fallback: AppLocale = 'en-US'): AppLocale {
  if (typeof value !== 'string') return fallback
  const language = value.trim().toLowerCase().split(/[-;,\s]/, 1)[0]
  if (language === 'vi') return 'vi-VN'
  if (language === 'zh') return 'zh-CN'
  if (language === 'en') return 'en-US'
  return fallback
}
