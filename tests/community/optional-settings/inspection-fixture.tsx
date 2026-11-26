import { renderReview } from '../team-editions/review-renderer.tsx'
import { createSessionBrowserStopReader } from '../../../packages/teloa/workbench/src/client/conversation/inspection/session-browser-stop.ts'
import { SessionBrowserStopNotice } from '../../../packages/teloa/workbench/src/client/conversation/inspection/SessionBrowserStopNotice.tsx'
import { SidebarRightTabBody } from '../../../packages/teloa/workbench/src/client/conversation/inspection/SidebarRightTabBody.tsx'
import { SidebarRightTabTitle } from '../../../packages/teloa/workbench/src/client/conversation/inspection/SidebarRightTabTitle.tsx'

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

const titles = new Map<string, string>()
const subscribers = new Set<() => void>()
const subscribe = (listener: () => void) => {
  subscribers.add(listener)
  return () => {
    subscribers.delete(listener)
  }
}

function render(target = '甲', evidence = true, missing = false, initialTitle = '任务详情') {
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
      <div id="tab-title">
        <SidebarRightTabTitle
          initialTitle={initialTitle}
          readTitle={() => titles.get(target)}
          subscribe={subscribe}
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
    rename(target: string, title?: string) {
      if (title === undefined) titles.delete(target)
      else titles.set(target, title)
      subscribers.forEach((notify) => notify())
    },
    render,
  },
})
render()
