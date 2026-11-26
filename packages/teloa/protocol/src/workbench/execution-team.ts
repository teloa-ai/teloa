import { z } from 'zod'

// These identifiers are scoped to a single execution. They cannot address a conversation.
const memberId = z.string().regex(/^(lead|member-[1-9]\d*)$/u)
const taskId = z.string().regex(/^task-[1-9]\d*$/u)
const member = z.strictObject({
  id: memberId,
  name: z.string().min(1).max(160),
  status: z.enum(['running', 'inactive', 'provisioning', 'failed']),
})
const task = z.strictObject({
  id: taskId,
  subject: z.string().min(1).max(512),
  description: z.string().max(16384),
  status: z.enum(['pending', 'in_progress', 'completed']),
  ownerName: z.string().min(1).max(160).optional(),
  ready: z.boolean(),
  blockedBy: z.array(taskId).max(256),
  writeScopes: z.array(z.string().max(512)).max(32),
  writeScopeWarnings: z.array(z.string().max(512)).max(32),
})

export const executionTeamSnapshot = z
  .strictObject({
    members: z.array(member).max(17),
    tasks: z.array(task).max(256),
  })
  .refine((view) => {
    const members = new Set(view.members.map((item) => item.id))
    const names = new Set(view.members.map((item) => item.name))
    const tasks = new Set(view.tasks.map((item) => item.id))
    return (
      members.size === view.members.length &&
      tasks.size === view.tasks.length &&
      view.tasks.every(
        (item) =>
          (!item.ownerName || names.has(item.ownerName)) &&
          item.blockedBy.every((id) => tasks.has(id) && id !== item.id),
      )
    )
  }, 'invalid_execution_team_references')
export type ExecutionTeamSnapshot = z.infer<typeof executionTeamSnapshot>
export const executionTeamReceipt = z.strictObject({
  executionId: z.uuid(),
  view: executionTeamSnapshot.nullable(),
})
