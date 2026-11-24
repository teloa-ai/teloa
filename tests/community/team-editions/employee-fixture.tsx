import { renderReview } from './review-renderer.tsx'
import { IndustryEmployeeUpgradeReview } from '../../../packages/teloa/workbench/src/client/market-preparation/IndustryEmployeeUpgradeReview.tsx'
import type {
  EmployeeUpgradePreview,
  EmployeeUpgradeChoices,
} from '../../../packages/teloa/workbench/src/client/market-preparation/employee-preview.ts'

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
  renderReview(
    <IndustryEmployeeUpgradeReview
      preview={preview}
      busy={busy}
      confirm={(v) => calls.push(v)}
      cancel={() => calls.push('cancel')}
    />,
  )
}
Object.assign(window, { employeeReviewFixture: { show, calls } })
show('first')
