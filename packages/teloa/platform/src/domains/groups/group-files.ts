import type { Context } from 'cordis'
import { z } from 'zod'
import type { PoolClient } from 'pg'
import {
  groupFileGrant,
  groupMemberGrantChanges,
  groupReaderQuery,
  newGroupFile,
  type SharedGroupFile,
} from '@teloa/protocol'
import { contentDigest } from '@teloa/protocol/node'
import { pipeline } from 'node:stream/promises'
import type { TeamScope } from '../teams/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { groupRecord, requireGroupView, visibleGroups } from './access.ts'
import { changeFileGrants, memberFileGrants } from './file-grants.ts'
import { groupUploadQueue, receiveGroupFile, reserveGroupFile } from './file-uploads.ts'

const fileColumns = 'f.id,f.name,f.media_type AS "mediaType",f.bytes,f.digest'
const live = 'f.completed_at IS NOT NULL AND f.withdrawn_at IS NULL'
const grantForReader = `EXISTS(SELECT 1 FROM discussion_file_grants grant_row
  WHERE grant_row.file_id=f.id AND grant_row.employee_id=$3 AND grant_row.active)`

/** Use the same employee predicate on message cards and the download itself. */
export const messageFiles =
  `COALESCE((SELECT jsonb_agg(jsonb_build_object(
  'id',f.id,'name',f.name,'mediaType',f.media_type,'bytes',f.bytes,'digest',f.digest) ORDER BY r.position)
  FROM discussion_file_references r JOIN discussion_files f ON f.id=r.file_id
  WHERE r.message_id=m.id AND ` +
  live +
  ' AND ($3::uuid IS NULL OR ' +
  grantForReader +
  ")), '[]'::jsonb)"

export const withdrawnFiles =
  `EXISTS(SELECT 1 FROM discussion_file_references r JOIN discussion_files f ON f.id=r.file_id
  WHERE r.message_id=m.id AND f.withdrawn_at IS NOT NULL AND ($3::uuid IS NULL OR ` +
  grantForReader +
  '))'

async function fileAvailable(
  client: PoolClient,
  owner: TeamScope,
  group: string,
  id: string,
  employee: string | null,
) {
  await requireGroupView(client, owner, group, employee)
  const row = (
    await client.query<SharedGroupFile>(
      visibleGroups +
        ' SELECT ' +
        fileColumns +
        ' FROM discussion_files f WHERE f.group_id=$4 AND f.id::text=$5 AND ' +
        live +
        ' AND ($3::uuid IS NULL OR (' +
        grantForReader +
        ` AND EXISTS(SELECT 1 FROM discussion_file_references r
        JOIN visible_messages m ON m.id=r.message_id WHERE r.file_id=f.id)))`,
      [owner.workspace.id, owner.userId, employee, group, id],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'group_file_not_found')
  return row
}

export async function attachGroupFiles(
  client: PoolClient,
  group: string,
  message: string,
  files: string[],
) {
  const saved = await client.query(
    `INSERT INTO discussion_file_references(group_id,message_id,file_id,position)
     SELECT f.group_id,$2,f.id,selected.ordinal-1 FROM unnest($3::uuid[]) WITH ORDINALITY selected(id,ordinal)
     JOIN discussion_files f ON f.id=selected.id WHERE f.group_id=$1 AND ` + live,
    [group, message, files],
  )
  if (saved.rowCount !== files.length) throw new HttpError(404, 'group_file_not_found')
}

export function registerGroupFiles(ctx: Context) {
  const group = '/api/groups/:group',
    uploads = group + '/file-uploads',
    files = group + '/files',
    file = files + '/:file'
  ctx.http.route(ctx, 'POST', uploads, async ({ request, params }) => {
    const owner = await ctx.identity.require(request)
    const input = newGroupFile.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_group_file')
    return reserveGroupFile(ctx, owner, params.group!, input.data)
  })
  const enqueue = groupUploadQueue()
  ctx.http.route(ctx, 'PUT', uploads + '/:file/content', async ({ request, params }) => {
    const owner = await ctx.identity.require(request)
    return enqueue(() => receiveGroupFile(ctx, owner, params.group!, params.file!, request))
  })
  ctx.http.route(ctx, 'GET', files, async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request),
      groupId = params.group!
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    return ctx.database.transaction(async (c) => {
      await groupRecord(c, owner, groupId)
      const { rows } = await c.query<SharedGroupFile>(
        'SELECT ' +
          fileColumns +
          ' FROM discussion_files f WHERE f.group_id=$1 AND ' +
          live +
          ' ORDER BY f.completed_at DESC,f.id LIMIT 200',
        [groupId],
      )
      return { files: rows }
    })
  })
  ctx.http.route(ctx, 'GET', file + '/content', async ({ request, response, params, url }) => {
    const owner = await ctx.identity.require(request)
    const actor = groupReaderQuery.safeParse(Object.fromEntries(url.searchParams))
    if (!actor.success) throw new HttpError(400, 'invalid_group_actor')
    const meta = await ctx.database.transaction((c) =>
      fileAvailable(c, owner, params.group!, params.file!, actor.data.asEmployee ?? null),
    )
    const stream = await ctx.files.content.verifiedStream(meta)
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': meta.bytes,
      'content-digest': contentDigest(meta.digest),
      'content-disposition':
        "attachment; filename*=UTF-8''" + encodeURIComponent(meta.name).replace(/'/g, '%27'),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    await pipeline(stream, response)
  })
  ctx.http.route(ctx, 'GET', file + '/grants', async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    return ctx.database.transaction(async (c) => {
      await fileAvailable(c, owner, params.group!, params.file!, null)
      const { rows } = await c.query<{ employeeId: string; active: boolean; revision: number }>(
        `SELECT m.employee_id AS "employeeId",COALESCE(g.active,false) AS active,COALESCE(g.revision,0) AS revision
        FROM discussion_members m JOIN team_employees e ON e.id=m.employee_id AND e.status<>'retired'
        JOIN visible_teams t ON t.id=e.team_id AND t.workspace_id=$3 AND NOT t.is_example
        LEFT JOIN discussion_file_grants g ON g.employee_id=m.employee_id AND g.file_id=$2
        WHERE m.group_id=$1 AND m.active ORDER BY e.name,e.id`,
        [params.group, params.file, owner.workspace.id],
      )
      return { grants: rows }
    })
  })
  ctx.http.route(ctx, 'PUT', file + '/grants/:employee', async ({ request, params }) => {
    const owner = await ctx.identity.require(request)
    const input = groupFileGrant.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_group_file_grant')
    const { file, group, employee } = params
    if (!z.uuid().safeParse(file).success) throw new HttpError(404, 'group_file_not_found')
    return ctx.database.transaction(
      async (c) =>
        (
          await changeFileGrants(c, owner, group!, employee!, [{ ...input.data, fileId: file! }])
        )[0],
    )
  })
  const employeeGrants = group + '/members/:employee/file-grants'
  ctx.http.route(ctx, 'GET', employeeGrants, async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    return ctx.database.transaction((c) =>
      memberFileGrants(c, owner, params.group!, params.employee!),
    )
  })
  ctx.http.route(ctx, 'PUT', employeeGrants, async ({ request, params }) => {
    const owner = await ctx.identity.require(request)
    const input = groupMemberGrantChanges.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_group_file_grant')
    return ctx.database.transaction(async (c) => ({
      grants: await changeFileGrants(c, owner, params.group!, params.employee!, input.data.changes),
    }))
  })
  ctx.http.route(ctx, 'DELETE', file, async ({ request, params }) => {
    const owner = await ctx.identity.require(request),
      groupId = params.group!
    return ctx.database.transaction(async (c) => {
      await groupRecord(c, owner, groupId, true)
      const found = await c.query<{ withdrawn: boolean }>(
        'SELECT withdrawn_at IS NOT NULL AS withdrawn FROM discussion_files WHERE group_id=$1 AND id::text=$2 AND completed_at IS NOT NULL',
        [groupId, params.file],
      )
      if (!found.rows[0]) throw new HttpError(404, 'group_file_not_found')
      if (!found.rows[0].withdrawn) {
        await c.query('UPDATE discussion_files SET withdrawn_at=clock_timestamp() WHERE id=$1', [
          params.file,
        ])
        await appendWorkbenchChange(c, owner.workspace.id, { kind: 'groupChanged', groupId })
      }
      return { withdrawn: true }
    })
  })
}
