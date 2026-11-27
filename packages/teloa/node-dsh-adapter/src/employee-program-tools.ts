import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ParameterSchemaSpec } from '@deepseek-ai/dsh-tools'
import { skillPermitLifetimeMs } from '@teloa/protocol/node'
import { scopedToolCaller } from './scoped-tool-bridge.ts'

interface ProgramTool {
  kind: 'list' | 'run'
  name: string
  description: string
  parameters: ParameterSchemaSpec
}

export function registerProgramTools(
  ctx: Context,
  prefix: string,
  unavailable: string,
  tools: readonly ProgramTool[],
  call: { parse(input: unknown): object },
  result: { safeParse(input: unknown): { success: boolean; data?: unknown } },
) {
  const request = scopedToolCaller(
    ctx,
    prefix,
    unavailable,
    (value) => {
      const parsed = result.safeParse(value)
      if (parsed.success) return JSON.stringify(parsed.data)
    },
    skillPermitLifetimeMs,
  )
  for (const tool of tools) {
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
          request(call.parse({ ...args, kind: tool.kind }), execution.signal),
      }),
    )
  }
}
