import type { ComponentProps } from 'react'
import { CapabilitiesToolCard } from '../../../packages/teloa/workbench/src/client/conversation/inspection/CapabilitiesToolCard.tsx'
import { renderReview } from '../team-editions/review-renderer.tsx'

type Observation = ComponentProps<typeof CapabilitiesToolCard>['observation']
const observed = {
  state: 'observed',
  observedAt: '2026-10-01T14:20:00.000Z',
  skills: [{ name: '整理纪要', description: '汇总已选记录' }],
  connections: [{ name: 'mcp__notes__read', description: '查看已选笔记' }],
} as const
const states: Record<string, Observation> = {
  observed,
  empty: { ...observed, skills: [], connections: [] },
  missing: { state: 'observed', observedAt: observed.observedAt, skills: [] },
  pending: { state: 'pending' },
  failed: { state: 'failed', visibleDetail: '这一次查询已中断。' },
  unreadable: { state: 'unreadable' },
}
const visits: string[] = []
function review(state: string, openFailed = false) {
  const observation = states[state]!
  renderReview(
    <main id="sample">
      <CapabilitiesToolCard
        observation={observation}
        {...(state === 'observed' && {
          onOpenConversation: () => visits.push('original-conversation'),
          onInspect: () => visits.push('original-observation'),
        })}
        openFailed={openFailed}
      />
    </main>,
  )
}
review('observed')
Object.assign(globalThis, { capabilityCardReview: { review, visits } })
