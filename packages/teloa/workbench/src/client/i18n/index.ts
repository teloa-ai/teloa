import type { ProductLocale } from './locale.ts'
import type { MessageKey } from './messages.ts'
export type TeloaI18nSnapshot = Readonly<{
  locale: ProductLocale
  revision: number
}>

export type TeloaTranslate = (
  key: MessageKey,
  params?: Readonly<Record<string, string | number>>,
) => string

export type TeloaI18n = {
  readonly t: TeloaTranslate
  readonly getSnapshot: () => TeloaI18nSnapshot
  readonly subscribe: (listener: () => void) => () => void
}
