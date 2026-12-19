import { defineTool, type ToolDefinition, type ToolGroupUpdate } from 'solaris-agent'
import { WorkError } from '@teloa/contract'
import {
  readConversationIdentity,
  type TeloaConversationIdentity,
} from '../workspace-guard.ts'

export type TeloaDomainDispatcher = (
  method: string,
  payload: Record<string, unknown>,
  identity: TeloaConversationIdentity,
  signal: AbortSignal,
) => Promise<unknown>

type DeferredSpec = Readonly<{
  name: string
  method: string
  description: string
  parameters: Record<string, unknown>
  readOnly?: boolean
  requiresApproval?: boolean
}>

function buildGroupTools(
  groupId: string,
  specs: readonly DeferredSpec[],
  dispatch: TeloaDomainDispatcher,
): ToolDefinition[] {
  return specs.map(spec =>
    defineTool<Record<string, unknown>, unknown>({
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
      group: groupId,
      delivery: 'deferred',
      kind: 'teloa',
      idempotent: spec.readOnly === true,
      replay: spec.readOnly === true ? 'safe' : 'unsafe',
      ...(spec.requiresApproval
        ? {
            approvalPolicy: (_args, ctx) => {
              const identity = readConversationIdentity(ctx)
              if (identity.permissionMode === 'readonly') {
                return { status: 'deny', reason: `只读模式禁止调用 ${spec.name}。` }
              }
              return { status: 'require_approval', summary: `确认执行敏感操作 ${spec.name}` }
            },
          }
        : {}),
      execute: async (args, ctx) => {
        const identity = readConversationIdentity(ctx)
        if (!spec.readOnly && identity.permissionMode === 'readonly') {
          throw new WorkError('teloa/forbidden', `只读模式禁止执行写入操作 ${spec.name}。`)
        }
        return dispatch(spec.method, args ?? {}, identity, ctx.signal)
      },
    }),
  )
}

export const TELOA_DEFERRED_GROUP_IDS = [
  'teloa:tasks',
  'teloa:plans',
  'teloa:employees',
  'teloa:groups',
  'teloa:projects',
  'teloa:library',
  'teloa:business',
  'teloa:market',
  'teloa:security',
] as const

export type TeloaDeferredGroupId = (typeof TELOA_DEFERRED_GROUP_IDS)[number]

/**
 * Create all 9 deferred Solaris `ToolGroupUpdate` groups for Teloa's domain capabilities.
 * Because every tool carries `delivery: 'deferred'` and `group: groupId`, they consume zero
 * prompt tokens until the model discovers them on demand via Solaris's built-in `search_tools`.
 */
export function createTeloaDeferredToolGroups(
  dispatch: TeloaDomainDispatcher,
): Record<TeloaDeferredGroupId, ToolGroupUpdate> {
  return {
    'teloa:tasks': {
      kind: 'teloa',
      delivery: 'deferred',
      tools: buildGroupTools(
        'teloa:tasks',
        [
          {
            name: 'teloa_tasks_list',
            method: 'tasks/list',
            description: 'List Teloa tasks with optional status, roleId, projectId, or groupId filters.',
            parameters: {
              type: 'object',
              properties: {
                status: { type: 'string' },
                roleId: { type: 'string' },
                projectId: { type: 'string' },
                groupId: { type: 'string' },
                limit: { type: 'integer' },
              },
            },
            readOnly: true,
          },
          {
            name: 'teloa_tasks_create',
            method: 'tasks/create',
            description: 'Create a new Teloa task with title, goal, and optional assignee.',
            parameters: {
              type: 'object',
              properties: {
                requestId: { type: 'string' },
                fields: { type: 'object' },
                assignee: { type: 'object' },
              },
              required: ['requestId', 'fields'],
            },
          },
          {
            name: 'teloa_tasks_configure',
            method: 'tasks/configure',
            description: 'Update task configuration fields (goal, materials, assignee, acceptance criteria).',
            parameters: {
              type: 'object',
              properties: {
                requestId: { type: 'string' },
                taskId: { type: 'string' },
                expectedVersion: { type: 'integer' },
                fields: { type: 'object' },
              },
              required: ['requestId', 'taskId', 'expectedVersion', 'fields'],
            },
          },
          {
            name: 'teloa_tasks_transition',
            method: 'tasks/transition',
            description: 'Transition a task lifecycle status (accept, rework, cancel, close) with optional note/artifact.',
            parameters: {
              type: 'object',
              properties: {
                taskId: { type: 'string' },
                requestId: { type: 'string' },
                expectedVersion: { type: 'integer' },
                action: { type: 'string' },
                note: { type: 'string' },
                artifact: { type: 'object' },
              },
              required: ['taskId', 'requestId', 'expectedVersion', 'action'],
            },
          },
          {
            name: 'teloa_task_materials_list',
            method: 'task-materials/list',
            description: 'List materials attached to a task.',
            parameters: {
              type: 'object',
              properties: { taskId: { type: 'string' } },
              required: ['taskId'],
            },
            readOnly: true,
          },
          {
            name: 'teloa_artifacts_list',
            method: 'artifacts/list',
            description: 'List deliverables/artifacts generated for a task or session.',
            parameters: {
              type: 'object',
              properties: {
                taskId: { type: 'string' },
                runId: { type: 'string' },
                limit: { type: 'integer' },
              },
            },
            readOnly: true,
          },
        ],
        dispatch,
      ),
    },

    'teloa:plans': {
      kind: 'teloa',
      delivery: 'deferred',
      tools: buildGroupTools(
        'teloa:plans',
        [
          {
            name: 'teloa_plans_list',
            method: 'plans/list',
            description: 'List scheduled/recurring Teloa work plans.',
            parameters: {
              type: 'object',
              properties: { status: { type: 'string' }, roleId: { type: 'string' } },
            },
            readOnly: true,
          },
          {
            name: 'teloa_plans_create',
            method: 'plans/create',
            description: 'Create a recurring or scheduled work plan.',
            parameters: {
              type: 'object',
              properties: {
                requestId: { type: 'string' },
                fields: { type: 'object' },
              },
              required: ['requestId', 'fields'],
            },
          },
          {
            name: 'teloa_plans_edit',
            method: 'plans/edit',
            description: 'Edit or pause/resume an existing work plan.',
            parameters: {
              type: 'object',
              properties: {
                planId: { type: 'string' },
                expectedVersion: { type: 'integer' },
                fields: { type: 'object' },
              },
              required: ['planId', 'expectedVersion', 'fields'],
            },
          },
          {
            name: 'teloa_plans_occurrences',
            method: 'plans/occurrences',
            description: 'Inspect execution history and upcoming occurrences of a plan.',
            parameters: {
              type: 'object',
              properties: { planId: { type: 'string' }, limit: { type: 'integer' } },
              required: ['planId'],
            },
            readOnly: true,
          },
        ],
        dispatch,
      ),
    },

    'teloa:employees': {
      kind: 'teloa',
      delivery: 'deferred',
      tools: buildGroupTools(
        'teloa:employees',
        [
          {
            name: 'teloa_employees_list',
            method: 'roles/list',
            description: 'List all digital employees and their responsibilities.',
            parameters: { type: 'object', properties: {} },
            readOnly: true,
          },
          {
            name: 'teloa_employees_create',
            method: 'roles/create',
            description: 'Create a new digital employee role.',
            parameters: {
              type: 'object',
              properties: {
                requestId: { type: 'string' },
                fields: { type: 'object' },
              },
              required: ['requestId', 'fields'],
            },
          },
          {
            name: 'teloa_employees_edit',
            method: 'roles/edit',
            description: 'Update an existing digital employee role definition.',
            parameters: {
              type: 'object',
              properties: {
                roleId: { type: 'string' },
                expectedVersion: { type: 'integer' },
                fields: { type: 'object' },
              },
              required: ['roleId', 'expectedVersion', 'fields'],
            },
          },
          {
            name: 'teloa_employee_memory_read',
            method: 'role-memory/list',
            description: 'Read persisted long-term memories and daily logs for a digital employee.',
            parameters: {
              type: 'object',
              properties: { roleId: { type: 'string' }, limit: { type: 'integer' } },
              required: ['roleId'],
            },
            readOnly: true,
          },
          {
            name: 'teloa_employee_memory_save',
            method: 'role-memory/save',
            description: 'Record a verified long-term memory entry for a digital employee.',
            parameters: {
              type: 'object',
              properties: {
                roleId: { type: 'string' },
                content: { type: 'string' },
                kind: { type: 'string' },
              },
              required: ['roleId', 'content'],
            },
          },
        ],
        dispatch,
      ),
    },

    'teloa:groups': {
      kind: 'teloa',
      delivery: 'deferred',
      tools: buildGroupTools(
        'teloa:groups',
        [
          {
            name: 'teloa_groups_list',
            method: 'groups/list',
            description: 'List collaboration groups and members.',
            parameters: { type: 'object', properties: {} },
            readOnly: true,
          },
          {
            name: 'teloa_groups_messages',
            method: 'groups/messages',
            description: 'Read recent messages in a collaboration group.',
            parameters: {
              type: 'object',
              properties: { groupId: { type: 'string' }, limit: { type: 'integer' } },
              required: ['groupId'],
            },
            readOnly: true,
          },
          {
            name: 'teloa_groups_post',
            method: 'groups/post',
            description: 'Post a message or mention employees in a collaboration group.',
            parameters: {
              type: 'object',
              properties: {
                groupId: { type: 'string' },
                content: { type: 'string' },
                mentions: { type: 'array', items: { type: 'string' } },
              },
              required: ['groupId', 'content'],
            },
          },
          {
            name: 'teloa_groups_react',
            method: 'groups/react',
            description: 'Add an emoji reaction to a group message.',
            parameters: {
              type: 'object',
              properties: {
                groupId: { type: 'string' },
                messageId: { type: 'string' },
                emoji: { type: 'string' },
              },
              required: ['groupId', 'messageId', 'emoji'],
            },
          },
        ],
        dispatch,
      ),
    },

    'teloa:projects': {
      kind: 'teloa',
      delivery: 'deferred',
      tools: buildGroupTools(
        'teloa:projects',
        [
          {
            name: 'teloa_projects_list',
            method: 'projects/list',
            description: 'List Teloa projects.',
            parameters: { type: 'object', properties: {} },
            readOnly: true,
          },
          {
            name: 'teloa_projects_context',
            method: 'project-context/get',
            description: 'Read project context, linked resources, and personal project memories.',
            parameters: {
              type: 'object',
              properties: { projectId: { type: 'string' } },
              required: ['projectId'],
            },
            readOnly: true,
          },
          {
            name: 'teloa_projects_update',
            method: 'projects/edit',
            description: 'Update a project title, description, or status.',
            parameters: {
              type: 'object',
              properties: {
                projectId: { type: 'string' },
                expectedVersion: { type: 'integer' },
                fields: { type: 'object' },
              },
              required: ['projectId', 'expectedVersion', 'fields'],
            },
          },
        ],
        dispatch,
      ),
    },

    'teloa:library': {
      kind: 'teloa',
      delivery: 'deferred',
      tools: buildGroupTools(
        'teloa:library',
        [
          {
            name: 'teloa_library_tree',
            method: 'knowledge-tree/list',
            description: 'Browse the Teloa knowledge library folder hierarchy.',
            parameters: { type: 'object', properties: { parentId: { type: 'string' } } },
            readOnly: true,
          },
          {
            name: 'teloa_library_save_markdown',
            method: 'markdown-knowledge/save',
            description: 'Create or update a Markdown knowledge document in the library.',
            parameters: {
              type: 'object',
              properties: {
                resourceId: { type: 'string' },
                title: { type: 'string' },
                markdown: { type: 'string' },
                folderId: { type: 'string' },
              },
              required: ['title', 'markdown'],
            },
          },
          {
            name: 'teloa_library_materials',
            method: 'resources/list',
            description: 'List uploaded and authorized local materials in the library.',
            parameters: { type: 'object', properties: { limit: { type: 'integer' } } },
            readOnly: true,
          },
        ],
        dispatch,
      ),
    },

    'teloa:business': {
      kind: 'teloa',
      delivery: 'deferred',
      tools: buildGroupTools(
        'teloa:business',
        [
          {
            name: 'teloa_business_spaces',
            method: 'business-spaces/list',
            description: 'List business spaces and registered scopes.',
            parameters: { type: 'object', properties: {} },
            readOnly: true,
          },
          {
            name: 'teloa_business_query',
            method: 'business-data/query',
            description: 'Query structured business object records within authorized scopes.',
            parameters: {
              type: 'object',
              properties: {
                spaceId: { type: 'string' },
                objectType: { type: 'string' },
                filters: { type: 'object' },
                limit: { type: 'integer' },
              },
              required: ['spaceId', 'objectType'],
            },
            readOnly: true,
          },
          {
            name: 'teloa_business_sql_read',
            method: 'business-warehouse/query',
            description: 'Execute a guarded read-only SQL query against the Teloa Business Warehouse.',
            parameters: {
              type: 'object',
              properties: {
                spaceId: { type: 'string' },
                sql: { type: 'string' },
              },
              required: ['spaceId', 'sql'],
            },
            readOnly: true,
          },
          {
            name: 'teloa_business_record_write',
            method: 'business-records/apply',
            description: 'Create or update business records through a tracked change-set.',
            parameters: {
              type: 'object',
              properties: {
                spaceId: { type: 'string' },
                objectType: { type: 'string' },
                operations: { type: 'array', items: { type: 'object' } },
              },
              required: ['spaceId', 'objectType', 'operations'],
            },
          },
          {
            name: 'teloa_business_dashboards',
            method: 'business-dashboards/list',
            description: 'List business dashboards and computed widgets.',
            parameters: {
              type: 'object',
              properties: { spaceId: { type: 'string' } },
            },
            readOnly: true,
          },
        ],
        dispatch,
      ),
    },

    'teloa:market': {
      kind: 'teloa',
      delivery: 'deferred',
      tools: buildGroupTools(
        'teloa:market',
        [
          {
            name: 'teloa_market_catalog',
            method: 'market/catalog',
            description: 'Browse official and community skill/employee/industry catalog items.',
            parameters: {
              type: 'object',
              properties: { query: { type: 'string' }, kind: { type: 'string' } },
            },
            readOnly: true,
          },
          {
            name: 'teloa_create_draft',
            method: 'page-create-drafts/create',
            description: 'Create a structured draft for a reusable skill, employee, or business definition.',
            parameters: {
              type: 'object',
              properties: {
                entity: { type: 'string' },
                skill: { type: 'object' },
                payload: { type: 'object' },
              },
              required: ['entity'],
            },
          },
          {
            name: 'teloa_create_preview',
            method: 'page-create-drafts/preview',
            description: 'Preview a saved skill or capability draft before applying.',
            parameters: {
              type: 'object',
              properties: { draftId: { type: 'string' } },
              required: ['draftId'],
            },
            readOnly: true,
          },
          {
            name: 'teloa_create_revise',
            method: 'page-create-drafts/revise',
            description: 'Revise an unapplied draft with optimistic expectedBodyHash verification.',
            parameters: {
              type: 'object',
              properties: {
                draftId: { type: 'string' },
                expectedBodyHash: { type: 'string' },
                skill: { type: 'object' },
              },
              required: ['draftId', 'expectedBodyHash'],
            },
          },
        ],
        dispatch,
      ),
    },

    'teloa:security': {
      kind: 'teloa',
      delivery: 'deferred',
      tools: buildGroupTools(
        'teloa:security',
        [
          {
            name: 'teloa_security_actions_list',
            method: 'security-actions/list',
            description: 'List registered security-governed actions and approval status.',
            parameters: { type: 'object', properties: {} },
            readOnly: true,
          },
          {
            name: 'teloa_security_action_request',
            method: 'security-actions/request',
            description: 'Submit a governed security action for approval and audited execution.',
            parameters: {
              type: 'object',
              properties: {
                actionId: { type: 'string' },
                requestId: { type: 'string' },
                parameters: { type: 'object' },
              },
              required: ['actionId', 'requestId', 'parameters'],
            },
            requiresApproval: true,
          },
        ],
        dispatch,
      ),
    },
  }
}
