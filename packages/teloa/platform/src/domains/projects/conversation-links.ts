import type { Context } from 'cordis'
import { updateProjectConversationLink, type ProjectConversationLink } from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { commitProjectRequest, projectRecord } from './store.ts'

export function mountProjectConversationLinks(ctx: Context) {
  const root = '/api/projects/:project/private-conversation-links'
  ctx.http.route(ctx, 'GET', root, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    return ctx.database.transaction(async (c) => {
      const project = await projectRecord(c, owner, params.project!)
      const { rows } = await c.query<ProjectConversationLink>(
        `SELECT v.id AS "conversationId",v.title,v.archived_at IS NOT NULL AS archived
         FROM project_private_conversation_links l JOIN conversation_directory_titles v ON v.id=l.conversation_id
         WHERE l.project_id=$1 AND v.workspace_id=$2 AND v.owner_id=$3
         ORDER BY v.created_at DESC,v.id`,
        [project.id, owner.workspace.id, owner.userId],
      )
      return { projectId: project.id, links: rows }
    })
  })
  ctx.http.route(ctx, 'POST', root, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const input = updateProjectConversationLink.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_project_conversation_link')
    const requestId = input.data.requestId.toLowerCase()
    const { conversationId, linked } = input.data
    return ctx.database.transaction((c) =>
      commitProjectRequest(
        c,
        owner,
        requestId,
        {
          kind: 'private-conversation-link',
          project: params.project,
          conversationId,
          linked,
        },
        async () => {
          const project = await projectRecord(c, owner, params.project!, true)
          if (project.state === 'archived') throw new HttpError(409, 'project_closed')
          const match = await c.query(
            `SELECT 1 FROM conversation_directory_titles WHERE id=$1 AND workspace_id=$2 AND owner_id=$3`,
            [conversationId, owner.workspace.id, owner.userId],
          )
          if (!match.rowCount) throw new HttpError(404, 'conversation_not_found')
          const args = [project.id, conversationId]
          if (linked)
            await c.query(
              'INSERT INTO project_private_conversation_links(project_id,conversation_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
              args,
            )
          else
            await c.query(
              'DELETE FROM project_private_conversation_links WHERE project_id=$1 AND conversation_id=$2',
              args,
            )
          await appendWorkbenchChange(c, owner.workspace.id, {
            kind: 'projectChanged',
            projectId: project.id,
          })
          return {
            projectId: project.id,
            receipt: { projectId: project.id, conversationId, linked, requestId },
          }
        },
      ),
    )
  })
}
