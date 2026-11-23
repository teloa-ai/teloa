import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { requireConversation } from '../conversations/index.ts'
import { primaryAssistantEnvironment } from '../environments/index.ts'
import { groupRecord } from '../groups/index.ts'
import type { TeamScope } from '../teams/index.ts'

export interface SideParent {
  kind: 'conversation' | 'group'
  id: string
}
export const parentColumn = (parent: SideParent) =>
  parent.kind === 'group' ? 'group_id' : 'parent_id'

export async function requireParent(c: PoolClient, owner: TeamScope, parent: SideParent) {
  if (parent.kind === 'group') return groupRecord(c, owner, parent.id)
  return requireConversation(c, owner, parent.id)
}

/** Only the primary assistant's private binding can receive a group quotation. */
export async function privateGroupTarget(ctx: Context, c: PoolClient, owner: TeamScope) {
  const environment = await primaryAssistantEnvironment(c, owner)
  return {
    target: await ctx.nodes.registry.assistantTarget(c, owner, environment),
    employeeId: null,
  }
}
