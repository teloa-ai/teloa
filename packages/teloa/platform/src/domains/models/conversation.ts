import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { editConversationModel, type ConversationModels } from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'
import type { WorkspaceModelSettings } from './index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

async function choice(c: PoolClient, owner: TeamScope, id: string, lock = false) {
  const { rows } = await c.query<Pick<ConversationModels, 'accountId' | 'revision' | 'archived'>>(
    `SELECT c.composer_model_id AS "accountId", c.composer_model_revision AS revision, c.archived_at IS NOT NULL AS archived
     FROM conversations c JOIN directory_conversations v ON v.id=c.id WHERE c.id::text=$1 AND c.workspace_id=$2 AND c.owner_id=$3 AND NOT c.is_side
     AND NOT EXISTS(SELECT 1 FROM employee_dialogues e WHERE e.conversation_id=c.id)` +
      (lock ? ' FOR UPDATE OF c' : ''),
    [id, owner.workspace.id, owner.userId],
  )
  if (!rows[0]) throw new HttpError(404, 'private_conversation_not_found')
  return rows[0]
}

export function registerConversationModels(ctx: Context, models: WorkspaceModelSettings) {
  const route = '/conversations/:id/model'
  async function state(c: PoolClient, owner: TeamScope, id: string): Promise<ConversationModels> {
    const selected = await choice(c, owner, id)
    const { preferences, choices } = await models.read(c, owner)
    return {
      ...selected,
      defaultId: preferences.primaryId,
      choices: choices.map(({ id, name, model, active }) => ({ id, name, model, active })),
    }
  }
  ctx.http.route(ctx, 'GET', route, async ({ request, url, params }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    return ctx.database.transaction((c) => state(c, owner, params.id!))
  })
  ctx.http.route(ctx, 'PUT', route, async ({ request, url, params }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const parsed = editConversationModel.safeParse(await jsonBody(request))
    if (!parsed.success) throw new HttpError(422, 'invalid_conversation_model')
    const { accountId, expectedRevision } = parsed.data,
      id = params.id!
    return ctx.database.transaction(async (c) => {
      const current = await choice(c, owner, id, true)
      if (
        current.accountId === accountId &&
        (current.revision === expectedRevision || current.revision === expectedRevision + 1)
      )
        return state(c, owner, id)
      if (current.archived || current.revision !== expectedRevision)
        throw new HttpError(409, 'conversation_model_changed')
      if (
        accountId &&
        !(await models.read(c, owner)).choices.some((row) => row.id === accountId && row.active)
      )
        throw new HttpError(409, 'model_unavailable')
      await c.query(
        'UPDATE conversations SET composer_model_id=$2,composer_model_revision=composer_model_revision+1 WHERE id=$1',
        [id, accountId],
      )
      await appendWorkbenchChange(c, owner.workspace.id, {
        kind: 'conversationDirectoryChanged',
        editedConversationId: id,
      })
      return state(c, owner, id)
    })
  })
}
