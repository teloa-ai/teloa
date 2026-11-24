import type { ChildProcess } from 'node:child_process'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ParameterSchemaSpec } from '@deepseek-ai/dsh-tools'
import {
  recordEntryCall,
  recordEntryResult,
  type ChatTurn,
  type RecordEntryCall,
} from '@teloa/protocol/node'
import { connectScopedTool, scopedToolCaller } from './scoped-tool-bridge.ts'

const prefix = 'teloa-record-entry-'
const text = { type: 'string', required: true } as const
const tools = [
  {
    kind: 'types',
    name: 'teloa_record_entry_types',
    description:
      'List the record types that this employee is authorized to add to in this task. The response describes the fields. Use next as after to continue.',
    parameters: { after: { type: 'string' } },
  },
  {
    kind: 'enter',
    name: 'teloa_record_enter',
    description:
      'Create one new record in the authorized team record type. Use the returned type and definition version, a stable short entryKey for this observation within the task, and the typed fields. Reuse the exact key and fields if the receipt is missing.',
    parameters: {
      recordTypeId: text,
      definitionVersionId: text,
      entryKey: text,
      fields: { type: 'object', required: true, additionalProperties: true },
    },
  },
] as const satisfies readonly {
  kind: RecordEntryCall['kind']
  name: string
  description: string
  parameters: ParameterSchemaSpec
}[]
export const recordEntryToolNames = tools.map((t) => t.name)

export function connectRecordEntry(
  child: ChildProcess,
  call: NonNullable<ChatTurn['recordEntry']>,
) {
  return connectScopedTool(child, prefix, (raw) => recordEntryCall.safeParse(raw).data, call)
}
export function registerRecordEntry(ctx: Context) {
  const request = scopedToolCaller(ctx, prefix, 'Record entry unavailable', (raw) => {
    const parsed = recordEntryResult.safeParse(raw)
    if (parsed.success) return JSON.stringify(parsed.data)
  })
  for (const tool of tools)
    ctx.tools.register(
      defineTool({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        output: { schema: { type: 'string' }, render: (_args, v) => [{ type: 'text', text: v }] },
        execute: (args, execution) =>
          request(recordEntryCall.parse({ ...args, kind: tool.kind }), execution.signal),
      }),
    )
}
