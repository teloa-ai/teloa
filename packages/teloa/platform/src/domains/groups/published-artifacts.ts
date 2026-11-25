import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  groupArtifactQuery,
  groupReaderQuery,
  type GroupArtifactEntry,
  type GroupPost,
} from '@teloa/protocol'
import { availablePublishedArtifacts } from '../publications/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { sendEvidence } from '../evidence/index.ts'
import { HttpError } from '../http/index.ts'
import { groupRecord, requireGroupView, visibleGroups } from './access.ts'

export const messagePublishedArtifacts =
  `COALESCE((SELECT jsonb_agg(jsonb_build_object(
  'id',p.id,'title',p.title,'version',p.version,'digest',p.digest,'targetName',p.target_name) ORDER BY ref.ordinal)
  FROM discussion_published_artifacts ref JOIN (` +
  availablePublishedArtifacts +
  `) p ON p.id=ref.publication_id
  WHERE ref.message_id=m.id),'[]'::jsonb)`

export async function attachPublishedArtifacts(
  c: PoolClient,
  owner: TeamScope,
  message: string,
  refs: NonNullable<GroupPost['publishedArtifacts']>,
) {
  const result = await c.query(
    `WITH permitted AS (` +
      availablePublishedArtifacts +
      ` AND p.id=ANY($4::uuid[]) ORDER BY p.id FOR SHARE OF p)
     INSERT INTO discussion_published_artifacts(message_id,publication_id,ordinal)
     SELECT $6,p.id,r.ordinal-1 FROM unnest($4::uuid[],$5::text[]) WITH ORDINALITY r(id,digest,ordinal)
     JOIN permitted p ON p.id=r.id AND p.digest=r.digest`,
    [
      owner.workspace.id,
      owner.userId,
      null,
      refs.map((r) => r.id),
      refs.map((r) => r.digest),
      message,
    ],
  )
  if (result.rowCount !== refs.length) throw new HttpError(404, 'group_artifact_unavailable')
}

async function requireReference(
  c: PoolClient,
  owner: TeamScope,
  group: string,
  message: string,
  publication: string,
  employee: string | null,
) {
  await groupRecord(c, owner, group)
  const result = await c.query(
    visibleGroups +
      ` SELECT 1 FROM visible_messages m
     JOIN discussion_published_artifacts r ON r.message_id=m.id
     WHERE m.group_id=$4 AND m.id=$5 AND r.publication_id=$6`,
    [owner.workspace.id, owner.userId, employee, group, message, publication],
  )
  if (!result.rowCount) throw new HttpError(404, 'group_artifact_unavailable')
}
export function registerGroupArtifacts(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/api/groups/:group/published-artifacts',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      const input = groupArtifactQuery.safeParse(Object.fromEntries(url.searchParams))
      if (!input.success) throw new HttpError(400, 'invalid_group_artifact_query')
      const { asEmployee, cursor, limit, history } = input.data
      const group = params.group!,
        employee = asEmployee ?? null
      return ctx.database.transaction(async (c) => {
        await requireGroupView(c, owner, group, employee)
        // A later version counts only if this reader can still see it in this group.
        const { rows } = await c.query<{ items: GroupArtifactEntry[]; total: number }>(
          visibleGroups +
            `, last_share AS (
          SELECT DISTINCT ON(p.id) p.*,m.id AS message_id,m.position,m.created_at,
            jsonb_build_object('kind',CASE WHEN m.employee_id IS NULL THEN 'owner' ELSE 'employee' END,'name',e.name) AS author
          FROM visible_messages m JOIN discussion_published_artifacts r ON r.message_id=m.id
          LEFT JOIN team_employees e ON e.id=m.employee_id
          JOIN (` +
            availablePublishedArtifacts +
            `) p ON p.id=r.publication_id WHERE m.group_id=$4
          ORDER BY p.id,m.position DESC
        ), ranked AS (
          SELECT *,max(version) OVER(PARTITION BY kind,source_key,team_id,project_id) AS newest FROM last_share
        ), matches AS (
          SELECT * FROM ranked WHERE (version<newest)=$5
        ), page AS (
          SELECT * FROM matches WHERE $6::bigint IS NULL OR (position,id)<($6::bigint,$7::uuid)
          ORDER BY position DESC,id DESC LIMIT $8
        ) SELECT (SELECT count(*)::int FROM matches) AS total,COALESCE(jsonb_agg(jsonb_build_object(
          'id',id,'title',title,'version',version,'digest',digest,'targetName',target_name,
          'messageId',message_id,'position',position::text,'createdAt',created_at,'author',author) ORDER BY position DESC,id DESC),'[]'::jsonb) AS items FROM page`,
          [
            owner.workspace.id,
            owner.userId,
            employee,
            group,
            history === 'earlier',
            cursor?.[0] ?? null,
            cursor?.[1] ?? null,
            limit + 1,
          ],
        )
        const { items, total } = rows[0]!
        const last = items[limit - 1]
        return {
          total,
          items: items.slice(0, limit),
          next: items.length > limit && last ? last.position + ':' + last.id : null,
        }
      })
    },
  )
  const path = '/api/groups/:group/messages/:message/published-artifacts/:publication'
  function reader(url: URL, params: Record<string, string | undefined>) {
    const query = groupReaderQuery.safeParse(Object.fromEntries(url.searchParams))
    if (!query.success) throw new HttpError(422, 'invalid_group_reader')
    if (Object.values(params).some((id) => !z.uuid().safeParse(id).success))
      throw new HttpError(404, 'group_artifact_unavailable')
    return query.data.asEmployee ?? null
  }
  ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request),
      employee = reader(url, params)
    return ctx.database.transaction(async (c) => {
      await requireReference(
        c,
        owner,
        params.group!,
        params.message!,
        params.publication!,
        employee,
      )
      const detail = await ctx.publicationReads.detail(c, owner, params.publication!, employee)
      if (!detail.content) throw new HttpError(410, 'publication_withdrawn')
      return detail
    })
  })
  ctx.http.route(ctx, 'GET', path + '/files/:file', async ({ request, params, url, response }) => {
    const owner = await ctx.identity.require(request),
      employee = reader(url, params)
    const file = await ctx.database.transaction(async (c) => {
      await requireReference(
        c,
        owner,
        params.group!,
        params.message!,
        params.publication!,
        employee,
      )
      return ctx.publicationReads.file(c, owner, params.publication!, params.file!, employee)
    })
    await sendEvidence(response, file)
  })
}
