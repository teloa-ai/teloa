import { useState } from 'react'
import {
  ResourceRecovery,
  type RecoveryFailure,
} from '../../../packages/teloa/workbench/src/client/conversation/recovery/ResourceRecovery.tsx'
import { renderReview } from '../team-editions/review-renderer.tsx'

const records: RecoveryFailure[] = [
  {
    id: 'later',
    turn: 2,
    at: '2026-01-10T10:00:00Z',
    reason: '资料版本已撤回',
    messages: [
      { id: 'original', text: '核对两份记录\n保留这一行。', otherContentCount: 1 },
      { id: 'file-only', text: '', otherContentCount: 2 },
    ],
  },
  {
    id: 'earlier',
    turn: 1,
    at: '2026-01-09T10:00:00Z',
    reason: '所选资料已不可用',
    messages: [{ id: 'previous', text: '先核对旧版本', otherContentCount: 0 }],
  },
]

function Review() {
  const [scope, setScope] = useState('original')
  const [draft, setDraft] = useState('已写的草稿')
  const [attached, setAttached] = useState(false)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [readFailed, setFailed] = useState(false)
  const calls = useState<string[]>([])[0]
  Object.assign(globalThis, {
    recoveryReview: { calls, setScope, setBusy, setAttached, setFailed },
  })
  return (
    <>
      <ResourceRecovery
        scope={scope}
        page={{
          scope: 'original',
          failures: more ? records : records.slice(0, 1),
          hasOlder: !more,
        }}
        loading={busy}
        readFailed={readFailed}
        blocked={!!draft || attached || busy}
        refresh={() => {
          calls.push('refresh')
          setMore(false)
          setFailed(false)
        }}
        older={() => {
          calls.push('older')
          setMore(true)
        }}
        restore={(text) => {
          if (draft || attached || busy) return false
          setDraft(text)
          return true
        }}
      />
      <textarea
        aria-label="对话草稿"
        value={draft}
        onChange={(event) => setDraft(event.currentTarget.value)}
      />
    </>
  )
}

renderReview(<Review />)
