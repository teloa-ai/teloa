import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-skill'
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  capabilityObservation,
  capabilityToolName,
  type CapabilityObservation,
} from '@teloa/protocol'

export function registerPrivateCapabilities(
  ctx: Context,
  observed?: (session: string, call: string, observation: CapabilityObservation) => void,
) {
  ctx.tools.register(
    defineTool({
      name: capabilityToolName,
      description:
        'Read the skill labels and registered MCP tools visible to this private assistant in its current directory. Registration does not establish connection health.',
      parameters: {},
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      execute: async (_args, execution) => {
        const agent = execution.agent
        if (!agent || agent.session.header.parentSession || execution.parent)
          throw Error('private_capabilities_unavailable')
        const presets = ctx.get('agentPresets')
        const skills = presets?.serviceFor(agent, 'skills') ?? agent.ctx.get('skills')
        if (!skills) throw Error('private_skill_directory_unavailable')
        const catalog = await skills.list({
          cwd: agent.session.header.cwd,
          scope: agent,
          signal: execution.signal,
        })
        execution.signal?.throwIfAborted()
        const tools = presets?.serviceFor(agent, 'tools') ?? agent.ctx.tools
        const snapshot = capabilityObservation.safeParse({
          observedAt: new Date().toISOString(),
          skills: catalog
            .filter((skill) => skill.provider !== 'teloa-builtin')
            .map(({ name, description }) => ({ name, description })),
          connections: tools
            .schemas(agent)
            .filter((tool) => tool.name.startsWith('mcp__'))
            .map(({ name, description }) => ({ name, description })),
        })
        if (!snapshot.success) throw Error('private_capabilities_unreadable')
        if (execution.callId) observed?.(String(agent.id), execution.callId, snapshot.data)
        return JSON.stringify(snapshot.data)
      },
    }),
  )
}
