import type { ComponentProps } from 'react'
import { EmployeeMentionReference } from '../../../packages/teloa/workbench/src/client/conversation/references/EmployeeMentionReference.tsx'
import { EmployeeMentionReplyLabel } from '../../../packages/teloa/workbench/src/client/conversation/references/EmployeeMentionReplyLabel.tsx'
import { UserTextRun } from '../../../packages/teloa/workbench/src/client/conversation/primitives/user-text.tsx'
import { renderReview } from '../team-editions/review-renderer.tsx'

const reference = { teamId: 'team-sample', employeeId: 'employee-private-id', version: 2 }
const messageId = 'message-original'
const directory = { ...reference, name: '  值班分析员  ' }
const atSend = { ...reference, messageId, name: '历史值班员' }

const cases = {
  current: { directoryName: directory, messageName: atSend },
  previous: { directoryName: { ...directory, version: 3 }, messageName: atSend },
  unavailable: {
    directoryName: { ...directory, teamId: 'other-team' },
    messageName: { ...atSend, messageId: 'other-message' },
  },
  differentEmployee: { directoryName: { ...directory, employeeId: 'other-person' } },
  withdrawn: {},
}

function review(state: keyof typeof cases) {
  renderReview(
    <p id="sample">
      <UserTextRun text="请 " />
      <EmployeeMentionReference reference={reference} messageId={messageId} {...cases[state]} />
      <UserTextRun text=" 核对交接记录。@同事" />
    </p>,
  )
}

review('current')
function reviewReply(props: ComponentProps<typeof EmployeeMentionReplyLabel>) {
  renderReview(
    <section id="reply-sample">
      <p>已核对交接记录。</p>
      <EmployeeMentionReplyLabel {...props} />
    </section>,
  )
}
Object.assign(globalThis, { reviewMention: review, reviewReply })
