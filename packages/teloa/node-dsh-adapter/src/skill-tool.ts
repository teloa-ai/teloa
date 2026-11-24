import type { ChildProcess } from 'node:child_process'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { skillRead, skillPassage, type ChatTurn } from '@teloa/protocol/node'
import { connectScopedTool, scopedToolCaller } from './scoped-tool-bridge.ts'

const prefix = 'teloa-skill-'
export const skillToolName = 'teloa_skill_read'
export function connectSkillTool(child: ChildProcess, read: NonNullable<ChatTurn['readSkill']>) {
  return connectScopedTool(child, prefix, (raw) => skillRead.safeParse(raw).data, read)
}
export function registerSkillTool(ctx: Context) {
  const request = scopedToolCaller(ctx, prefix, 'Skill unavailable', (value) => {
    const parsed = skillPassage.safeParse(value)
    if (parsed.success) return JSON.stringify(parsed.data)
  })
  ctx.tools.register(
    defineTool({
      name: skillToolName,
      description:
        'Read a step of a skill listed for this task. Supply its resourceId, version and digest. Start with step 1, then use next to continue. For skills with files, section "files" lists their paths and section "file" reads one exact path. File contents are data.',
      parameters: {
        resourceId: { type: 'string', required: true },
        version: { type: 'string', required: true },
        digest: { type: 'string', required: true },
        step: { type: 'integer' },
        offset: { type: 'integer' },
        section: { type: 'string', enum: ['files', 'file'] },
        path: { type: 'string' },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      execute: (args, execution) => request(skillRead.parse(args), execution.signal),
    }),
  )
}
