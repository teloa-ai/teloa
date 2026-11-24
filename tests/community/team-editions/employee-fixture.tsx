import { createRoot } from 'react-dom/client'
import { I18nProvider } from '../../../packages/teloa/workbench/src/client/i18n/provider.tsx'
import { translateMessage } from '../../../packages/teloa/workbench/src/client/i18n/messages.ts'
import type { TeloaI18n } from '../../../packages/teloa/workbench/src/client/i18n/index.ts'
import { prototypeThemes } from '../../../packages/teloa/workbench/src/brand/prototype-theme.ts'
import theme from '../../../packages/teloa/workbench/src/client/theme-tokens.module.css'
import { IndustryEmployeeUpgradeReview } from '../../../packages/teloa/workbench/src/client/market-preparation/IndustryEmployeeUpgradeReview.tsx'
import type {
  EmployeeUpgradePreview,
  EmployeeUpgradeChoices,
} from '../../../packages/teloa/workbench/src/client/market-preparation/employee-preview.ts'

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
const calls: (EmployeeUpgradeChoices | 'cancel')[] = []
function show(digest: string, busy = false) {
  const preview: EmployeeUpgradePreview = {
    digest,
    items: [
      {
        itemInstanceId: 'keeper',
        change: {
          name: '档案员',
          mayPause: true,
          fields: [
            {
              field: 'duty',
              current: '按本地清单点验',
              candidate: '按模板清单点验',
              change: 'conflict',
            },
          ],
        },
      },
      {
        itemInstanceId: 'checker',
        change: {
          name: '复核员',
          mayPause: false,
          fields: [
            {
              field: 'dataScope',
              current: '本团队清单',
              candidate: '团队清单与附件',
              change: 'update',
            },
          ],
        },
      },
    ],
  }
  root.render(
    <I18nProvider runtime={runtime}>
      <IndustryEmployeeUpgradeReview
        preview={preview}
        busy={busy}
        confirm={(v) => calls.push(v)}
        cancel={() => calls.push('cancel')}
      />
    </I18nProvider>,
  )
}
Object.assign(window, { employeeReviewFixture: { show, calls } })
show('first')
