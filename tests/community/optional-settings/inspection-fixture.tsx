import { renderReview } from '../team-editions/review-renderer.tsx'
import { createSessionBrowserStopReader } from '../../../packages/teloa/workbench/src/client/conversation/inspection/session-browser-stop.ts'
import { SessionBrowserStopNotice } from '../../../packages/teloa/workbench/src/client/conversation/inspection/SessionBrowserStopNotice.tsx'
import { SidebarRightTabBody } from '../../../packages/teloa/workbench/src/client/conversation/inspection/SidebarRightTabBody.tsx'

let allowed = false,
  state = 'unconfirmed',
  reads = 0
let changed = () => {}
const reader = createSessionBrowserStopReader(
  async () => {
    reads++
    return { state }
  },
  (listener) => {
    changed = listener
    return () => {
      changed = () => {}
    }
  },
  () => allowed,
)

function render(target = '甲', evidence = true, missing = false) {
  renderReview(
    <>
      <div id="notice">
        <SessionBrowserStopNotice reader={reader} />
      </div>
      <div id="detail">
        <SidebarRightTabBody
          target={target}
          hasEvidence={evidence}
          render={(view) =>
            missing ? null : (
              <p>
                {target}
                {view === 'report' ? '报告' : '依据'}
              </p>
            )
          }
        />
      </div>
    </>,
  )
}
Object.assign(globalThis, {
  inspection: {
    status(value: string, eligible: boolean, notify = true) {
      state = value
      allowed = eligible
      if (notify) changed()
    },
    reads: () => reads,
    render,
  },
})
render()
