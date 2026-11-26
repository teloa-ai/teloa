import { renderReview } from '../team-editions/review-renderer.tsx'
import { TeamAction } from '../../../packages/teloa/workbench/src/client/conversation/agent-team/TeamAction.tsx'
import { teamTranslation } from '../../../packages/teloa/workbench/src/client/conversation/agent-team/locales.ts'
import type { ExecutionTeamView } from '../../../packages/teloa/workbench/src/client/conversation/agent-team/team-view.ts'
import '../../../packages/teloa/workbench/src/client/conversation/design-platform.css'

const sample: ExecutionTeamView = {
  members: [
    { id: 'lead', name: '值班助手', status: 'running', model: '示例模型' },
    { id: 'clock', name: '时间核对员', status: 'inactive', detailId: 'published-detail' },
    { id: 'reader', name: '资料核对员', status: 'provisioning' },
  ],
  tasks: [
    {
      id: 'A-2',
      subject: '对照两份交接记录',
      description: '按时间顺序核对交接记录，保留每条记录的日期和来源。'.repeat(9),
      ownerName: '时间核对员',
      status: 'pending',
      ready: false,
      blockedBy: ['A-1'],
      writeScopes: [],
      writeScopeWarnings: [],
    },
  ],
}
const opened: string[] = []
function render(
  execution = 'first',
  state: 'ready' | 'loading' | 'unavailable' | 'compact' = 'ready',
  allowOpen: boolean | 'fail' = true,
) {
  const team =
    state === 'compact'
      ? { members: sample.members.slice(0, 1), tasks: [] }
      : state === 'ready'
        ? sample
        : undefined
  renderReview(
    <header style={{ containerType: 'inline-size' }}>
      <TeamAction
        executionId={execution}
        currentMemberId="lead"
        t={teamTranslation('zh-CN')}
        team={team}
        loading={state === 'loading'}
        onOpenMember={
          allowOpen
            ? (id) => {
                if (allowOpen === 'fail') throw new Error('internal detail failure')
                opened.push(id)
              }
            : undefined
        }
      />
    </header>,
  )
}
Object.assign(globalThis, { agentTeamFixture: { render, opened } })
render()
