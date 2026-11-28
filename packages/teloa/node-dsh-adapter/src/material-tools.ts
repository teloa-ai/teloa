import { connectScopedTool, scopedToolCaller } from './scoped-tool-bridge.ts'
import type { FixedMaterialRef } from '@teloa/protocol'
import type { ChildProcess } from 'node:child_process'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ParameterSchemaSpec } from '@deepseek-ai/dsh-tools'
import {
  materialToolCall,
  materialToolResult,
  type ChatTurn,
  type MaterialToolCall,
} from '@teloa/protocol/node'

const prefix = 'teloa-material-'
const text = { type: 'string', required: true } as const
const edition = {
  documentId: text,
  version: { type: 'integer', required: true },
  digest: text,
} as const
const declarations = [
  {
    kind: 'references',
    description:
      'List fixed material editions shared with the current project or attached to this task that you can still read. Pass next as after to continue.',
    parameters: { after: { type: 'string' } },
  },
  {
    kind: 'list',
    description:
      'List the materials the current employee may read. Use the returned document ID, version and digest to read a passage.',
    parameters: { after: { type: 'string' } },
  },
  {
    kind: 'search',
    description:
      'Search authorized, indexed materials for a keyword. Results include the source version, digest and a matching excerpt.',
    parameters: { query: text, after: { type: 'string' } },
  },
  {
    kind: 'read',
    description:
      'Read one passage of a fixed material version. Use next as the offset for the following passage.',
    parameters: { ...edition, offset: { type: 'integer' } },
  },
  {
    kind: 'revise',
    description:
      'Save a new version of a document you have permission to edit. Use the current document ID, version and digest. This creates a version for your team and retains the shared original.',
    parameters: {
      ...edition,
      title: text,
      format: { type: 'string', enum: ['text', 'markdown'], required: true },
      body: text,
    },
  },
] as const satisfies readonly {
  kind: MaterialToolCall['kind']
  description: string
  parameters: ParameterSchemaSpec
}[]
const name = (kind: MaterialToolCall['kind']) => 'teloa_material_' + kind
export const materialToolNames = (canEdit: boolean) =>
  declarations.filter((d) => canEdit || d.kind !== 'revise').map((d) => name(d.kind))

type Available = NonNullable<ChatTurn['materials']>
export function connectMaterialTools(child: ChildProcess, access: Available) {
  return connectScopedTool(
    child,
    prefix,
    (raw) => {
      const parsed = materialToolCall.safeParse(raw)
      if (parsed.success && (parsed.data.kind !== 'revise' || access.canEdit)) return parsed.data
    },
    access.call,
  )
}

export function registerMaterialTools(
  ctx: Context,
  canEdit: boolean,
  observed?: (session: string, call: string, value: FixedMaterialRef) => void,
) {
  const request = scopedToolCaller(ctx, prefix, 'Material unavailable', (value) => {
    const parsed = materialToolResult.safeParse(value)
    if (parsed.success) return JSON.stringify(parsed.data)
  })
  for (const declaration of declarations) {
    if (declaration.kind === 'revise' && !canEdit) continue
    ctx.tools.register(
      defineTool({
        name: name(declaration.kind),
        description: declaration.description,
        parameters: declaration.parameters,
        output: { schema: { type: 'string' }, render: (_args, v) => [{ type: 'text', text: v }] },
        execute: async (args, execution) => {
          const result = await request(
            materialToolCall.parse({ ...args, kind: declaration.kind }),
            execution.signal,
          )
          const agent = execution.agent
          if (
            observed &&
            declaration.kind === 'revise' &&
            agent &&
            !agent.session.header.parentSession &&
            !execution.parent &&
            execution.callId
          ) {
            const saved = materialToolResult.parse(JSON.parse(result))
            if (saved.kind === 'saved') {
              const { documentId, version, digest } = saved
              observed(String(agent.id), execution.callId, { documentId, version, digest })
            }
          }
          return result
        },
      }),
    )
  }
}
