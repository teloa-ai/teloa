import type { ChildProcess } from 'node:child_process'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ParameterSchemaSpec } from '@deepseek-ai/dsh-tools'
import { recordChangeCommand, recordChangeReceipt, type RecordChangeCommand } from '@teloa/protocol'
import type { ChatTurn } from '@teloa/protocol/node'
import { connectScopedTool, scopedToolCaller } from './scoped-tool-bridge.ts'

const prefix = 'teloa-record-change-'
const text = { type: 'string', required: true } as const,
  number = { type: 'integer', required: true } as const
const tools = [
  {
    kind: 'prepare',
    name: 'teloa_record_change_prepare',
    description:
      'Prepare a reviewable correction to local team records you may read. Each edit identifies one exact source fact and the fields to replace. Use a stable key within this task, expectedRevision 0 for the first draft, then the previous draft revision to revise. Official records are updated only if the owner adopts the submitted edition.',
    parameters: {
      key: text,
      title: text,
      expectedRevision: number,
      edits: {
        type: 'array',
        required: true,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            factId: text,
            fields: { type: 'object', required: true, additionalProperties: true },
          },
        },
      },
    },
  },
  {
    kind: 'submit',
    name: 'teloa_record_change_submit',
    description:
      'Submit the prepared edition and digest for the owner to review. Use the receipt of the prepared edition. This does not change the records.',
    parameters: { changeId: text, revision: number, digest: text },
  },
] as const satisfies readonly {
  kind: RecordChangeCommand['kind']
  name: string
  description: string
  parameters: ParameterSchemaSpec
}[]
export const recordChangeToolNames = tools.map((t) => t.name)
export function connectRecordChanges(
  child: ChildProcess,
  call: NonNullable<ChatTurn['recordChanges']>,
) {
  return connectScopedTool(child, prefix, (raw) => recordChangeCommand.safeParse(raw).data, call)
}
export function registerRecordChanges(ctx: Context) {
  const request = scopedToolCaller(ctx, prefix, 'Record change unavailable', (raw) => {
    const parsed = recordChangeReceipt.safeParse(raw)
    if (parsed.success) return JSON.stringify(parsed.data)
  })
  for (const tool of tools)
    ctx.tools.register(
      defineTool({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        output: {
          schema: { type: 'string' },
          render: (_args, value) => [{ type: 'text', text: value }],
        },
        execute: (args, execution) =>
          request(recordChangeCommand.parse({ ...args, kind: tool.kind }), execution.signal),
      }),
    )
}
