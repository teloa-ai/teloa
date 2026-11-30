import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { projectMilestoneCall, projectMilestoneResult, type ChatTurn } from '@teloa/protocol/node'
import { connectScopedTool, scopedToolCaller } from './scoped-tool-bridge.ts'

const prefix = 'teloa-milestone-'
const listTool = 'teloa_project_milestones'
const submitTool = 'teloa_project_submit_milestone'
export const projectMilestoneToolNames = [listTool, submitTool]

export function connectProjectMilestoneTools(
  child: ChildProcess,
  call: NonNullable<ChatTurn['projectMilestones']>,
) {
  return connectScopedTool(child, prefix, (raw) => projectMilestoneCall.safeParse(raw).data, call)
}

export function registerProjectMilestoneTools(ctx: Context) {
  const request = scopedToolCaller(ctx, prefix, 'Project milestone unavailable', (value) => {
    const parsed = projectMilestoneResult.safeParse(value)
    if (parsed.success) return JSON.stringify(parsed.data)
  })
  const output = {
    schema: { type: 'string' },
    render: (_args: object, text: string) => [{ type: 'text' as const, text }],
  } as const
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
}
