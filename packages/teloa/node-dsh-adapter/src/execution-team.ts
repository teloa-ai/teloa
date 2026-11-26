import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-experimental-agent-team'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ExecutionTeamSnapshot } from '@teloa/protocol'
import { mountExecutionHelpers } from './execution-helpers.ts'

export const checklistTools = ['team_task_create', 'team_task_list', 'team_task_update']
const textOutput = {
  schema: { type: 'string' as const },
  render: (_args: unknown, value: string) => [{ type: 'text' as const, text: value }],
}

/** Restoring a native session restores its old board. Only newly published events can admit a row to this turn. */
export function observeExecutionTeam(
  ctx: Context,
  emit: (session: string, view: ExecutionTeamSnapshot) => void,
) {
  const members = new Map<string, string>()
  const tasks = new Map<string, string>()
  const assistants = new Map<string, ExecutionTeamSnapshot['members'][number]>()
  const assigned = new Map<string, string>()
  let creating = 0
  let root: Agent | undefined
  let last: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  function currentView(root: Agent): ExecutionTeamSnapshot {
    const roster = ctx.agentTeams.listMembers(root).flatMap((member) => {
      const id = member.role === 'lead' ? 'lead' : members.get(member.id)
      return id ? [{ id, name: member.name, status: member.status }] : []
    })
    roster.push(...assistants.values())
    const names = new Set(roster.map((member) => member.name))
    const board = ctx.agentTeams.listTasks(root).flatMap((task) => {
      const id = tasks.get(task.id)
      if (!id || task.status === 'deleted') return []
      const owner =
        task.ownerName === 'lead' ? (assigned.get(task.id) ?? task.ownerName) : task.ownerName
      return [
        {
          id,
          subject: task.subject,
          description: task.description,
          status: task.status,
          ...(owner && names.has(owner) ? { ownerName: owner } : {}),
          ready: task.ready,
          blockedBy: task.blockedBy.flatMap((blocker) => tasks.get(blocker) ?? []),
          writeScopes: task.writeScopes.slice(0, 32).map((scope) => scope.slice(0, 512)),
          writeScopeWarnings: task.writeScopeWarnings
            .flatMap((warning) => {
              const other = /^write scopes overlap with (task-\d+)$/u.exec(warning)?.[1]
              const visible = other && tasks.get(other)
              return visible ? ['write scopes overlap with ' + visible] : []
            })
            .slice(0, 32),
        },
      ]
    })
    return { members: roster, tasks: board }
  }
  function publish() {
    clearTimeout(timer)
    timer = undefined
    if (!root) return
    let view: ExecutionTeamSnapshot
    try {
      view = currentView(root)
    } catch {
      // A damaged or disposed native projection cannot invalidate an ordinary conversation reply.
      return
    }
    const encoded = JSON.stringify(view)
    if (encoded !== last) {
      last = encoded
      emit(String(root.id), view)
    }
  }
  function schedule() {
    timer ??= setTimeout(publish, 80).unref()
  }
  ctx.on('agent/created', ({ agent }) => {
    if (!root && !agent.session.header.parentSession) {
      root = agent
      schedule()
    }
    return undefined
  })
  ctx.on('session/event', (session, event) => {
    if (!root || session !== root.session) return
    if (event.type === 'team/member' && String(event.data.teamId) === String(root.id)) {
      const member = event.data.member
      if (member.phase === 'provisioning' && !members.has(member.id))
        members.set(member.id, 'member-' + (members.size + 1))
      if (members.has(member.id)) schedule()
    } else if (event.type === 'team/task' && String(event.data.teamId) === String(root.id)) {
      const task = event.data.task
      if (task.revision === 1 && !tasks.has(task.id)) tasks.set(task.id, 'task-' + (tasks.size + 1))
      if (tasks.has(task.id)) schedule()
    }
  })
  ctx.on('agent/status', ({ agent }) => {
    const helper = assistants.get(agent.id)
    if (helper && helper.status !== 'failed' && agent.status === 'running')
      helper.status = 'running'
    if (agent === root && agent.status !== 'running') publish()
    else if (agent === root || members.has(agent.id)) schedule()
  })
  ctx.effect(() => () => clearTimeout(timer))

  function lead(agent: Agent | undefined) {
    if (!root || root !== agent) throw Error('execution_team_unavailable')
    return root
  }
  mountExecutionHelpers(ctx, {
    lead,
    publish,
    admit(native, name) {
      if (members.size >= 8 || [...assistants.values()].some((member) => member.name === name))
        throw Error('execution_helper_unavailable')
      const member = { id: 'member-' + (members.size + 1), name, status: 'provisioning' as const }
      members.set(native, member.id)
      assistants.set(native, member)
      return member
    },
    async assign(parent, id, member) {
      const task = ctx.agentTeams.listTasks(parent).find((task) => tasks.get(task.id) === id)
      if (!task || task.status !== 'pending') throw Error('execution_task_unavailable')
      await ctx.agentTeams.updateTask(parent, {
        taskId: task.id,
        expectedRevision: task.revision,
        action: 'claim',
      })
      assigned.set(task.id, member.name)
    },
  })
  function workItem(task: ReturnType<typeof ctx.agentTeams.getTask>) {
    return {
      id: tasks.get(task.id),
      revision: task.revision,
      subject: task.subject,
      description: task.description,
      status: task.status,
    }
  }
  ctx.tools.register(
    defineTool({
      name: 'team_task_create',
      description:
        'Add an item to the checklist for this execution. Only the current execution can update it.',
      parameters: {
        subject: { type: 'string', required: true },
        description: { type: 'string', required: true },
      },
      output: textOutput,
      async execute(args, execution) {
        const parent = lead(execution.agent)
        if (tasks.size + creating >= 256) throw Error('execution_checklist_full')
        creating++
        try {
          return JSON.stringify(workItem(await ctx.agentTeams.createTask(parent, args)))
        } finally {
          creating--
        }
      },
    }),
  )
  ctx.tools.register(
    defineTool({
      name: 'team_task_list',
      description: 'Read checklist items and their revisions for the current execution.',
      parameters: {},
      output: textOutput,
      execute: async (_args, execution) =>
        JSON.stringify(
          ctx.agentTeams
            .listTasks(lead(execution.agent))
            .filter((task) => tasks.has(task.id))
            .map(workItem),
        ),
    }),
  )
  ctx.tools.register(
    defineTool({
      name: 'team_task_update',
      description:
        'Claim, release or complete a current checklist item using its displayed id and revision.',
      parameters: {
        task_id: { type: 'string', required: true },
        expected_revision: { type: 'integer', required: true },
        action: { type: 'string', enum: ['claim', 'release', 'complete'], required: true },
      },
      output: textOutput,
      execute: async (args, execution) => {
        const agent = lead(execution.agent)
        const item = ctx.agentTeams
          .listTasks(agent)
          .find((task) => tasks.get(task.id) === args.task_id)
        if (!item) throw Error('execution_task_unavailable')
        const updated = await ctx.agentTeams.updateTask(agent, {
          taskId: item.id,
          expectedRevision: args.expected_revision,
          action: args.action,
        })
        if (args.action === 'release') assigned.delete(item.id)
        return JSON.stringify(workItem(updated))
      },
    }),
  )
}
