import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '../../../packages/teloa/workbench/src/client/i18n/provider.tsx'
import { translateMessage } from '../../../packages/teloa/workbench/src/client/i18n/messages.ts'
import type { TeloaI18n } from '../../../packages/teloa/workbench/src/client/i18n/index.ts'
import { prototypeThemes } from '../../../packages/teloa/workbench/src/brand/prototype-theme.ts'
import theme from '../../../packages/teloa/workbench/src/client/theme-tokens.module.css'
const snapshot = { locale: 'zh-CN', revision: 1 } as const
const runtime: TeloaI18n = {
  t: (key, params) => translateMessage(snapshot.locale, key, params),
  getSnapshot: () => snapshot,
  subscribe: () => () => {},
}
for (const [key, value] of Object.entries(prototypeThemes.light))
  document.body.style.setProperty(key, value)
document.body.classList.add(theme.tokens)
const root = createRoot(document.getElementById('root')!)
export function renderReview(content: ReactNode) {
  root.render(<I18nProvider runtime={runtime}>{content}</I18nProvider>)
}
