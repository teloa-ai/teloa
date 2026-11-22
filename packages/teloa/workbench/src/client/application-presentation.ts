import { resolveProductLocale } from './i18n/locale.ts'
export type ApplicationPresentation = Readonly<{
  schema: 'teloa.application-presentation/v1'
  product: 'Free' | 'Pro' | 'Enterprise'
  account: Readonly<{ displayName: string; email: string }> | null
}>
export function applicationProductName(
  product: ApplicationPresentation['product'],
  locale: string,
): string {
  if (product !== 'Free') return product
  const language = resolveProductLocale(locale)
  return language === 'zh-CN' ? '社区版' : language.startsWith('zh-') ? '社區版' : 'Community'
}
