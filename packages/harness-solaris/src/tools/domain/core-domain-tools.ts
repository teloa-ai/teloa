import { defineTool, type ToolDefinition } from 'solaris-agent'
import { WorkError } from '@teloa/contract'
import {
  readConversationIdentity,
  type TeloaConversationIdentity,
} from '../workspace-guard.ts'
import { createSkillHttpTool, type SkillHttpPorts } from './skill-http.ts'

export type TeloaKnowledgePort = Readonly<{
  search: (
    identity: TeloaConversationIdentity,
    input: { query: string; limit?: number; scope?: string },
    signal: AbortSignal,
  ) => Promise<unknown>
  read: (
    identity: TeloaConversationIdentity,
    input: { resourceId: string; segment?: number; offset?: number; limit?: number },
    signal: AbortSignal,
  ) => Promise<unknown>
}>

export type TeloaSkillLoadPort = Readonly<{
  load: (
    identity: TeloaConversationIdentity,
    input: { skillId: string; expectedSha256?: string },
    signal: AbortSignal,
  ) => Promise<unknown>
}>

export type TeloaWorkPort = Readonly<{
  directory: (identity: TeloaConversationIdentity, signal: AbortSignal) => Promise<unknown>
  dispatch: (
    identity: TeloaConversationIdentity,
    input: { targetEmployeeId: string; goal: string; taskId?: string; groupId?: string; requestId?: string },
    signal: AbortSignal,
  ) => Promise<unknown>
  status: (
    identity: TeloaConversationIdentity,
    input: { runId?: string; taskId?: string },
    signal: AbortSignal,
  ) => Promise<unknown>
  stop: (
    identity: TeloaConversationIdentity,
    input: { runId: string; reason?: string },
    signal: AbortSignal,
  ) => Promise<unknown>
  resume: (
    identity: TeloaConversationIdentity,
    input: { runId: string; instruction?: string },
    signal: AbortSignal,
  ) => Promise<unknown>
}>

export type CoreDomainToolsOptions = Readonly<{
  knowledge?: TeloaKnowledgePort
  skills?: TeloaSkillLoadPort
  work?: TeloaWorkPort
  skillHttp?: SkillHttpPorts
  describeCapabilities?: (identity: TeloaConversationIdentity) => unknown | Promise<unknown>
}>

function requirePort<T>(port: T | undefined, label: string): T {
  if (!port) {
    throw new WorkError('teloa/source-unavailable', `${label} 暂未启用。`)
  }
  return port
}

export function createCoreDomainTools(options: CoreDomainToolsOptions = {}): ToolDefinition[] {
  const tools: ToolDefinition[] = [
    defineTool<Record<string, never>, unknown>({
      name: 'teloa_capabilities',
      description:
        'Inspect the current Teloa caller identity, available deferred tool groups (discoverable via search_tools), installed skills, and MCP connectors.',
      parameters: {
        type: 'object',
        properties: {},
      },
      kind: 'teloa',
      idempotent: true,
      replay: 'safe',
      execute: async (_args, ctx) => {
        const identity = readConversationIdentity(ctx)
        const extra = options.describeCapabilities ? await options.describeCapabilities(identity) : {}
        return {
          identity,
          deferredToolGroups: [
            'teloa:tasks',
            'teloa:plans',
            'teloa:employees',
            'teloa:groups',
            'teloa:projects',
            'teloa:library',
            'teloa:business',
            'teloa:market',
            'teloa:security',
            'mcp:*',
          ],
          hint: 'Use Solaris built-in search_tools to activate any deferred teloa:* or mcp:* tool group on demand.',
          ...(typeof extra === 'object' && extra !== null ? extra : {}),
        }
      },
    }),

    defineTool<{ query: string; limit?: number; scope?: string }, unknown>({
      name: 'teloa_knowledge_search',
      description:
        'Search authorized Teloa knowledge base documents, role knowledge bindings, or frozen task-run knowledge snapshots.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query keywords.' },
          limit: { type: 'integer', description: 'Maximum hits to return (default 8).' },
          scope: { type: 'string', description: 'Optional scope filter (role, project, task, library).' },
        },
        required: ['query'],
      },
      kind: 'teloa',
      idempotent: true,
      replay: 'safe',
      execute: async (args, ctx) => {
        const identity = readConversationIdentity(ctx)
        return requirePort(options.knowledge, '知识检索服务').search(identity, args, ctx.signal)
      },
    }),

    defineTool<{ resourceId: string; segment?: number; offset?: number; limit?: number }, unknown>({
      name: 'teloa_knowledge_read',
      description:
        'Read a specific segment or byte/line slice of an authorized Teloa knowledge resource by resourceId.',
      parameters: {
        type: 'object',
        properties: {
          resourceId: { type: 'string', description: 'Teloa knowledge resource ID.' },
          segment: { type: 'integer', description: 'Optional chunk/segment index.' },
          offset: { type: 'integer', description: 'Optional character offset.' },
          limit: { type: 'integer', description: 'Optional maximum characters to read.' },
        },
        required: ['resourceId'],
      },
      kind: 'teloa',
      idempotent: true,
      replay: 'safe',
      execute: async (args, ctx) => {
        const identity = readConversationIdentity(ctx)
        return requirePort(options.knowledge, '知识读取服务').read(identity, args, ctx.signal)
      },
    }),

    defineTool<{ skillId: string; expectedSha256?: string }, unknown>({
      name: 'teloa_skill_load',
      description:
        'Load a Teloa-managed skill bundle with optional frozen SHA-256 verification for controlled task runs.',
      parameters: {
        type: 'object',
        properties: {
          skillId: { type: 'string', description: 'Skill identifier to load.' },
          expectedSha256: { type: 'string', description: 'Optional frozen snapshot digest for verification.' },
        },
        required: ['skillId'],
      },
      kind: 'teloa',
      idempotent: true,
      replay: 'safe',
      execute: async (args, ctx) => {
        const identity = readConversationIdentity(ctx)
        return requirePort(options.skills, '技能加载服务').load(identity, args, ctx.signal)
      },
    }),

    defineTool<Record<string, never>, unknown>({
      name: 'teloa_work_directory',
      description: 'List available Teloa digital employees, active runs, and delegation targets for the owner.',
      parameters: {
        type: 'object',
        properties: {},
      },
      kind: 'teloa',
      idempotent: true,
      replay: 'safe',
      execute: async (_args, ctx) => {
        const identity = readConversationIdentity(ctx)
        return requirePort(options.work, '工作派发服务').directory(identity, ctx.signal)
      },
    }),

    defineTool<
      { targetEmployeeId: string; goal: string; taskId?: string; groupId?: string; requestId?: string },
      unknown
    >({
      name: 'teloa_work_dispatch',
      description: 'Dispatch a tracked work run to a specific Teloa digital employee.',
      parameters: {
        type: 'object',
        properties: {
          targetEmployeeId: { type: 'string', description: 'Target digital employee (role) ID.' },
          goal: { type: 'string', description: 'Clear task goal and acceptance criteria.' },
          taskId: { type: 'string', description: 'Optional existing task ID to attach the run to.' },
          groupId: { type: 'string', description: 'Optional group ID context.' },
          requestId: { type: 'string', description: 'Optional idempotency key.' },
        },
        required: ['targetEmployeeId', 'goal'],
      },
      kind: 'teloa',
      replay: 'unsafe',
      idempotent: false,
      execute: async (args, ctx) => {
        const identity = readConversationIdentity(ctx)
        return requirePort(options.work, '工作派发服务').dispatch(identity, args, ctx.signal)
      },
    }),

    defineTool<{ runId?: string; taskId?: string }, unknown>({
      name: 'teloa_work_status',
      description: 'Inspect the current status, progress, and deliverables of a Teloa task run.',
      parameters: {
        type: 'object',
        properties: {
          runId: { type: 'string', description: 'Task run ID.' },
          taskId: { type: 'string', description: 'Task ID.' },
        },
      },
      kind: 'teloa',
      idempotent: true,
      replay: 'safe',
      execute: async (args, ctx) => {
        const identity = readConversationIdentity(ctx)
        return requirePort(options.work, '工作状态服务').status(identity, args, ctx.signal)
      },
    }),

    defineTool<{ runId: string; reason?: string }, unknown>({
      name: 'teloa_work_stop',
      description: 'Stop an active Teloa task run cleanly.',
      parameters: {
        type: 'object',
        properties: {
          runId: { type: 'string', description: 'Task run ID to stop.' },
          reason: { type: 'string', description: 'Optional stop reason.' },
        },
        required: ['runId'],
      },
      kind: 'teloa',
      replay: 'unsafe',
      idempotent: false,
      execute: async (args, ctx) => {
        const identity = readConversationIdentity(ctx)
        return requirePort(options.work, '工作控制服务').stop(identity, args, ctx.signal)
      },
    }),

    defineTool<{ runId: string; instruction?: string }, unknown>({
      name: 'teloa_work_resume',
      description: 'Resume a paused or stopped Teloa task run with optional follow-up instructions.',
      parameters: {
        type: 'object',
        properties: {
          runId: { type: 'string', description: 'Task run ID to resume.' },
          instruction: { type: 'string', description: 'Optional follow-up instruction.' },
        },
        required: ['runId'],
      },
      kind: 'teloa',
      replay: 'unsafe',
      idempotent: false,
      execute: async (args, ctx) => {
        const identity = readConversationIdentity(ctx)
        return requirePort(options.work, '工作控制服务').resume(identity, args, ctx.signal)
      },
    }),
  ]

  if (options.skillHttp) {
    tools.push(createSkillHttpTool(options.skillHttp))
  }

  return tools
}
