import { en, traditional, zh } from './locales.ts'
import { shortcutLanguages, translations } from './additional-locales.ts'
import type { ProductLocale } from '../i18n/locale.ts'

export type ShortcutTranslate = (
  key: keyof typeof zh,
  params?: Record<string, string | number>,
) => string
export function shortcutLabels(locale: ProductLocale): ShortcutTranslate {
  const messages =
    locale === 'zh-CN' ? zh : locale.startsWith('zh') ? { ...zh, ...traditional } : en
  const column = shortcutLanguages.findIndex((language) => language === locale)
  return (key, params) =>
    (translations[key][column] ?? messages[key]).replace(/\{(\w+)\}/g, (match, name: string) =>
      String(params?.[name] ?? match),
    )
}
