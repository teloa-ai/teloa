import { useState } from 'react'
import { renderReview } from '../team-editions/review-renderer.tsx'
import { TrajectoryView } from '../../../packages/teloa/workbench/src/client/conversation/trajectory/TrajectoryView.tsx'
import { trajectoryTranslation } from '../../../packages/teloa/workbench/src/client/conversation/trajectory/locales.ts'
import type { TrajectoryTurnModel } from '../../../packages/teloa/workbench/src/client/conversation/trajectory/inspection-data.ts'
import '../../../packages/teloa/workbench/src/client/conversation/design-platform.css'

const t = trajectoryTranslation('zh-CN')
let loads = 0,
  images = 0
const synthetic = (actor: string, sensitive: boolean): TrajectoryTurnModel[] => [
  {
    turn: 1,
    groups: [
      {
        title: '核对值班安排',
        cells: [
          {
            index: 10,
            recordId: 'ask',
            kind: 'user',
            sourceSeq: 10,
            text: actor + '的值班问题',
            startedAt: 1000,
            timeSeconds: 0,
          },
          {
            index: 11,
            recordId: 'reply',
            kind: 'message',
            text: actor + '的答复',
            outputDetail: '已核对合成日程',
            sourceSeq: 11,
            startedAt: 1200,
            timeSeconds: 1.1,
          },
          {
            index: 12,
            recordId: 'lookup',
            kind: 'tool',
            callId: 'read-note',
            toolName: 'read_note',
            sourceSeq: 12,
            text: actor + '的资料核对',
            payloadDetail: '{"name":"本周安排"}',
            outputDetail:
              actor === '结构化结果'
                ? JSON.stringify({ name: '本周安排' })
                : sensitive
                  ? '合成旧术语木兰'
                  : '已更正的摘要',
            startedAt: 2300,
            timeSeconds: 0.25,
          },
          {
            index: 13,
            recordId: 'nested-lookup',
            kind: 'subtool',
            callId: 'nested-note',
            toolName: 'read_line',
            text: '读取一行',
            sourceSeq: 13,
            startedAt: 2310,
            timeSeconds: 0.05,
          },
        ],
      },
    ],
  },
]
const older: TrajectoryTurnModel = {
  turn: 0,
  groups: [
    {
      title: '历史轮次',
      cells: [
        {
          index: 9,
          recordId: 'first',
          kind: 'user',
          text: '早期合成记录',
          startedAt: 500,
          timeSeconds: 0,
        },
      ],
    },
  ],
}
function Fixture({
  actor,
  sensitive,
  empty,
}: {
  actor: string
  sensitive: boolean
  empty: boolean
}) {
  const [duration, setDuration] = useState(false)
  const [expandedActor, more] = useState<string | null>(null)
  const expanded = expandedActor === actor
  const turns: TrajectoryTurnModel[] = empty
    ? []
    : actor === '长执行'
      ? [
          {
            turn: 1,
            groups: [
              {
                title: '历史',
                cells: Array.from({ length: 180 }, (_, i) => ({
                  index: i + 1,
                  kind: 'user',
                  recordId: 'long-' + i,
                  text: '合成事项 ' + (i + 1),
                  timeSeconds: null,
                })),
              },
            ],
          },
        ]
      : [...(expanded ? [older] : []), ...synthetic(actor, sensitive)]
  return (
    <TrajectoryView
      executionId={actor}
      turns={turns}
      actualDuration={duration}
      setActualDuration={setDuration}
      loadOlder={async () => {
        if (expanded || empty) return false
        loads++
        more(actor)
        return true
      }}
      hasOlderHistory={!expanded && !empty}
      historyStartSeq={expanded ? 9 : 10}
      t={t}
      renderImages={() => null}
      loadImage={async () => {
        images++
        throw new Error('No attachment was provided')
      }}
    />
  )
}
function render(actor = '甲组', sensitive = true, empty = false) {
  renderReview(<Fixture actor={actor} sensitive={sensitive} empty={empty} />)
}
Object.assign(globalThis, { traceFixture: { render, reads: () => ({ loads, images }) } })
render()
