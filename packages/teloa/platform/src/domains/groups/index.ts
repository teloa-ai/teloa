import type { Context } from 'cordis'
import {
  newDiscussionGroup,
  groupSettingsChange,
  groupReactionChange,
  groupPost,
  groupHistoryQuery,
  groupReaderQuery,
  groupTaskReference,
  type GroupSummary,
  type TeamGroupDirectory,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireFormalTeam } from '../teams/index.ts'
import { groupColumns, groupContainsTeam, groupRecord, participants } from './access.ts'
import { createGroup, changeGroup, groupDetail } from './members.ts'
import { groupHistory, postMessage, groupAttachment, withdrawAttachment } from './messages.ts'
import { changeOwnerReaction } from './reactions.ts'
import { registerGroupFiles } from './group-files.ts'
import { readTaskMessages, shareWithTask, unshareTaskMessage } from './task-references.ts'
import { registerGroupTasks } from './message-tasks.ts'
import { registerGroupArtifacts } from './published-artifacts.ts'

declare module 'cordis' {
  interface Context {
    groups: { forTask: typeof readTaskMessages; history: typeof groupHistory }
  }
}
export const groupsPlugin = {
  inject: [
    'database',
    'http',
    'identity',
    'materials',
    'files',
    'assignments',
    'teamAccess',
    'publicationReads',
  ],
  apply(ctx: Context) {
    registerGroupFiles(ctx)
    registerGroupTasks(ctx)
    registerGroupArtifacts(ctx)
    ctx.set('groups', { forTask: readTaskMessages, history: groupHistory })
    const list = '/api/groups',
      group = list + '/:group',
      messages = group + '/messages',
      file = group + '/attachments/:attachment',
      refs = group + '/task-references'
    ctx.http.route(ctx, 'GET', list, async ({ request, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const team = url.searchParams.get('team')
      return ctx.database.transaction(async (client) => {
        const from =
          ' FROM discussion_groups g LEFT JOIN dialogue_folder_entries filing ON filing.group_id=g.id WHERE g.workspace_id=$1 AND g.owner_id=$2'
        const columns = groupColumns + ',filing.folder_id AS "folderId"'
        if (team !== null) {
          await requireFormalTeam(client, owner, team)
          const { rows } = await client.query<TeamGroupDirectory['groups'][number]>(
            'SELECT ' +
              columns +
              `,(SELECT 1 + count(*)::integer FROM discussion_members m
                  JOIN team_employees e ON e.id=m.employee_id
                  JOIN visible_teams t ON t.id=e.team_id AND t.workspace_id=g.workspace_id AND NOT t.is_example
                  WHERE m.group_id=g.id AND m.active) AS "memberCount",
                (SELECT msg.created_at FROM discussion_messages msg
                  WHERE msg.group_id=g.id AND msg.position=g.last_position) AS "lastMessageAt"` +
              from +
              ' AND ' +
              groupContainsTeam +
              ' ORDER BY g.name,g.id',
            [owner.workspace.id, owner.userId, team],
          )
          return { teamId: team, groups: rows } satisfies TeamGroupDirectory
        }
        const { rows } = await client.query<GroupSummary>(
          'SELECT ' + columns + from + ' ORDER BY g.name,g.id',
          [owner.workspace.id, owner.userId],
        )
        return { groups: rows }
      })
    })
    ctx.http.route(ctx, 'GET', list + '/participants', async ({ request }) => {
      const owner = await ctx.identity.require(request)
      return { employees: await ctx.database.transaction((c) => participants(c, owner)) }
    })
    ctx.http.route(ctx, 'POST', list, async ({ request, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const input = newDiscussionGroup.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_group')
      return ctx.database.transaction((c) => createGroup(c, owner, input.data))
    })
    ctx.http.route(ctx, 'GET', group, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      return ctx.database.transaction((c) => groupDetail(c, owner, params.group!))
    })
    ctx.http.route(ctx, 'POST', group + '/changes', async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const input = groupSettingsChange.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_group_change')
      return ctx.database.transaction((c) => changeGroup(c, owner, params.group!, input.data))
    })
    ctx.http.route(ctx, 'GET', messages, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      const input = groupHistoryQuery.safeParse(Object.fromEntries(url.searchParams))
      if (!input.success) throw new HttpError(400, 'invalid_group_history_query')
      return ctx.database.transaction((c) => groupHistory(c, owner, params.group!, input.data))
    })
    ctx.http.route(
      ctx,
      'GET',
      group + '/message-requests/:id',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request)
        if (url.search) throw new HttpError(422, 'invalid_group_actor')
        return ctx.database.transaction(async (client) => {
          await groupRecord(client, owner, params.group!)
          const { rows } = await client.query<{ id: string; position: string }>(
            'SELECT id,position::text FROM discussion_messages WHERE group_id=$1 AND request_id::text=$2 AND author_id=$3 AND employee_id IS NULL',
            [params.group, params.id, owner.userId],
          )
          if (!rows[0]) throw new HttpError(404, 'group_message_receipt_not_found')
          return rows[0]
        })
      },
    )
    ctx.http.route(ctx, 'POST', messages, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.search) throw new HttpError(422, 'invalid_group_actor')
      const input = groupPost.safeParse(await jsonBody(request, 192 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_group_message')
      return ctx.database.transaction((c) => postMessage(ctx, c, owner, params.group!, input.data))
    })
    ctx.http.route(
      ctx,
      'POST',
      messages + '/:message/reactions',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request)
        const input = groupReactionChange.safeParse(await jsonBody(request))
        if (url.search || !input.success) throw new HttpError(422, 'invalid_group_reaction')
        return ctx.database.transaction((c) =>
          changeOwnerReaction(c, owner, params.group!, params.message!, input.data),
        )
      },
    )
    ctx.http.route(ctx, 'GET', file, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      const input = groupReaderQuery.safeParse(Object.fromEntries(url.searchParams))
      if (!input.success) throw new HttpError(400, 'invalid_group_actor')
      return ctx.database.transaction((c) =>
        groupAttachment(
          ctx,
          c,
          owner,
          params.group!,
          params.attachment!,
          input.data.asEmployee ?? null,
        ),
      )
    })
    ctx.http.route(ctx, 'DELETE', file, async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) =>
        withdrawAttachment(c, owner, params.group!, params.attachment!),
      )
    })
    ctx.http.route(ctx, 'POST', refs, async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      const input = groupTaskReference.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_group_reference')
      return ctx.database.transaction((c) => shareWithTask(c, owner, params.group!, input.data))
    })
    ctx.http.route(ctx, 'DELETE', refs + '/:task/:message', async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) =>
        unshareTaskMessage(c, owner, params.group!, params.task!, params.message!),
      )
    })
  },
}

export {
  readMemorySource as readGroupMemorySource,
  postMessage as postGroupMessage,
} from './messages.ts'
export { groupRecord, requireGroupView } from './access.ts'
