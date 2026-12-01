import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { projectMilestoneCall, projectMilestoneResult, type ChatTurn } from '@teloa/protocol/node'
import { connectScopedTool, scopedToolCaller } from './scoped-tool-bridge.ts'

const prefix = 'teloa-milestone-'
const listTool = 'teloa_project_milestones'
const submitTool = 'teloa_project_submit_milestone'
const proposeAdjustmentTool = 'teloa_project_propose_adjustment'
const readRetrospectiveTool = 'teloa_project_retrospective'
const submitRetrospectiveTool = 'teloa_project_submit_retrospective'
export const projectMilestoneToolNames = (adjustments?: true, retrospective?: true) =>
  retrospective
    ? [readRetrospectiveTool, submitRetrospectiveTool]
    : [listTool, submitTool, ...(adjustments ? [proposeAdjustmentTool] : [])]

export function connectProjectMilestoneTools(
  child: ChildProcess,
  call: NonNullable<ChatTurn['projectMilestones']>,
) {
  return connectScopedTool(child, prefix, (raw) => projectMilestoneCall.safeParse(raw).data, call)
}

export function registerProjectMilestoneTools(
  ctx: Context,
  adjustments?: true,
  retrospective?: true,
) {
  const request = scopedToolCaller(ctx, prefix, 'Project milestone unavailable', (value) => {
    const parsed = projectMilestoneResult.safeParse(value)
    if (parsed.success) return JSON.stringify(parsed.data)
  })
  const output = {
    schema: { type: 'string' },
    render: (_args: object, text: string) => [{ type: 'text' as const, text }],
  } as const
  if (retrospective) {
    ctx.tools.register(
      defineTool({
        name: readRetrospectiveTool,
        description: 'Read the completed project revision and latest retrospective version.',
        parameters: {},
        output,
        execute: (_, runtime) => request({ kind: 'read-retrospective' }, runtime.signal),
      }),
    )
    ctx.tools.register(
      defineTool({
        name: submitRetrospectiveTool,
        description:
          'Submit a retrospective for the owner to review. Use the project revision and base version from teloa_project_retrospective. Summarize what went well, what required rework, and what to do next time.',
        parameters: {
          expectedRevision: { type: 'integer', required: true },
          baseVersion: { type: 'integer', required: true },
          wentWell: { type: 'string', required: true },
          rework: { type: 'string', required: true },
          nextTime: { type: 'string', required: true },
        },
        output,
        execute: (retrospective, runtime) =>
          request(
            projectMilestoneCall.parse({
              kind: 'submit-retrospective',
              retrospective: { ...retrospective, requestId: randomUUID() },
            }),
            runtime.signal,
          ),
      }),
    )
    return
  }
  ctx.tools.register(
    defineTool({
      name: listTool,
      description:
        'Read the milestones, latest delivery versions and acceptance criteria of the project you lead.',
      parameters: {},
      output,
      execute: (_, runtime) => request({ kind: 'list' }, runtime.signal),
    }),
  )
  ctx.tools.register(
    defineTool({
      name: submitTool,
      description:
        'Submit a standalone milestone deliverable for the owner to review. Only submit when asked. Use the current project revision and latest milestone version from teloa_project_milestones. Reference the exact report versions you have permission to read. For a first delivery, use baseVersion 0.',
      parameters: {
        milestoneId: { type: 'string', required: true },
        expectedRevision: { type: 'integer', required: true },
        baseVersion: { type: 'integer', required: true },
        title: { type: 'string', required: true },
        body: { type: 'string', required: true },
        reports: {
          type: 'array',
          required: true,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              taskId: { type: 'string', required: true },
              version: { type: 'integer', required: true },
            },
          },
        },
      },
      output,
      execute: ({ milestoneId, ...delivery }, runtime) =>
        request(
          projectMilestoneCall.parse({
            kind: 'submit',
            milestoneId,
            delivery: { ...delivery, requestId: randomUUID() },
          }),
          runtime.signal,
        ),
    }),
  )
  if (adjustments) {
    ctx.tools.register(
      defineTool({
        name: proposeAdjustmentTool,
        description:
          'Propose project settings for the owner to review. Read the current project revision with teloa_project_milestones. Include only changed fields and describe affected tasks and budget. An empty dueDate clears it. Member changes specify the entire intended employeeIds list. Propose an ordered milestone plan only before the final milestone has submitted a delivery. Preserve submitted milestones, including their acceptance criteria, tasks and relative order. Use retained IDs and omit taskIds to retain their tasks. Submit new milestones without an ID. The proposal does not apply the changes.',
        parameters: {
          expectedRevision: { type: 'integer', required: true },
          goal: { type: 'string' },
          scope: { type: 'string' },
          outOfScope: { type: 'string' },
          dueDate: { type: 'string' },
          employeeIds: { type: 'array', items: { type: 'string' } },
          milestones: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                title: { type: 'string', required: true },
                acceptance: { type: 'string', required: true },
                taskIds: { type: 'array', items: { type: 'string' } },
              },
            },
          },
          reason: { type: 'string', required: true },
          taskIds: { type: 'array', required: true, items: { type: 'string' } },
          budget: { type: 'string', required: true },
        },
        output,
        execute: ({ expectedRevision, reason, taskIds, budget, dueDate, ...settings }, runtime) =>
          request(
            projectMilestoneCall.parse({
              kind: 'propose-adjustment',
              adjustment: {
                requestId: randomUUID(),
                expectedRevision,
                reason,
                impact: { taskIds, budget },
                settings: {
                  ...settings,
                  ...(dueDate === undefined ? {} : { dueDate: dueDate.trim() || null }),
                },
              },
            }),
            runtime.signal,
          ),
      }),
    )
  }
}
