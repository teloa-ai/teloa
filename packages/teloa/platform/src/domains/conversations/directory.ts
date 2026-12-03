import type { Context } from 'cordis'
import type { Pool } from 'pg'
import {
  conversationDirectoryQuery,
  conversationDirectoryCursor,
  type ConversationDirectoryItem,
  type ConversationDirectoryQuery,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'

function position(cursor: string | undefined, key: string) {
  if (!cursor) return null
  try {
    const parsed = conversationDirectoryCursor.parse(
      JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')),
    )
    if (parsed.key === key) return parsed
  } catch {
    /* The client may have opened an obsolete link. */
  }
  throw new HttpError(400, 'invalid_conversation_directory_cursor')
}
type Match = Omit<ConversationDirectoryItem, 'updatedAt'> & { updatedAt: Date; total: number }

async function readDirectory(pool: Pool, owner: TeamScope, input: ConversationDirectoryQuery) {
  const key = sha256(
    canonicalJson([
      owner.workspace.id,
      owner.userId,
      input.query,
      input.kind,
      input.folder ?? null,
      input.state,
      ...(input.project ? [input.project] : []),
    ]),
  )
  const after = position(input.cursor, key)
  if (input.folder && input.folder !== 'unfiled') {
    const allowed = await pool.query(
      'SELECT 1 FROM dialogue_folders WHERE id=$1 AND workspace_id=$2',
      [input.folder, owner.workspace.id],
    )
    if (!allowed.rowCount) throw new HttpError(404, 'dialogue_folder_not_found')
  }
  const result = await pool.query<Match>(
    `WITH visible AS MATERIALIZED (
       SELECT c.id,filing.folder_id AS "folderId",c.is_primary_assistant AS "isPrimary",c.title,c.management_revision AS "managementRevision",(c.archived_at IS NOT NULL) AS archived,
         v.directory_pinned AS pinned,d.include_project_memory AS "includeProjectMemory",
         CASE WHEN d.conversation_id IS NOT NULL THEN jsonb_build_object('id',person.id,'name',person.name,'avatarKey',person.avatar_key,'available',EXISTS(SELECT 1 FROM active_employee_dialogues live WHERE live.conversation_id=d.conversation_id),'teamId',person.team_id,'projectId',project.id,'projectTitle',project.title) END AS employee,
         date_trunc('milliseconds',greatest(last.created_at,c.created_at)) AS "updatedAt"
       FROM conversation_directory_titles c JOIN conversations v ON v.id=c.id LEFT JOIN dialogue_folder_entries filing ON filing.conversation_id=c.id
       LEFT JOIN employee_dialogues d ON d.conversation_id=c.id LEFT JOIN current_employee_profiles person ON person.id=d.employee_id LEFT JOIN projects project ON project.id=d.project_id
       LEFT JOIN LATERAL (SELECT created_at FROM conversation_messages WHERE conversation_id=c.id ORDER BY sequence DESC LIMIT 1) last ON true
       WHERE c.owner_id=$1 AND c.workspace_id=$2 AND (c.archived_at IS NOT NULL)=$9 AND ($8::text IS NULL OR $8='unfiled' AND filing.folder_id IS NULL OR filing.folder_id::text=$8) AND ($7='all' OR ($7='employee')=(d.conversation_id IS NOT NULL))
         AND ($10::uuid IS NULL OR (project.id=$10 AND project.owner_id=c.owner_id AND project.workspace_id=c.workspace_id))),
     matched AS MATERIALIZED (
       SELECT v.*,CASE WHEN hit.id IS NOT NULL THEN jsonb_build_object('messageId',hit.id,'snippet',substring(hit.body FROM greatest(1,hit.pos-40) FOR 170)) END AS match
       FROM visible v LEFT JOIN LATERAL (
          SELECT m.id,m.body,strpos(lower(m.body),lower($3)) AS pos FROM conversation_messages m
          WHERE $3<>'' AND m.conversation_id=v.id AND strpos(lower(m.body),lower($3))>0 ORDER BY m.sequence DESC LIMIT 1
       ) hit ON true WHERE $3='' OR strpos(lower(v.title),lower($3))>0 OR strpos(lower(v.employee->>'name'),lower($3))>0 OR strpos(lower(v.employee->>'projectTitle'),lower($3))>0 OR hit.id IS NOT NULL),
     page AS (SELECT * FROM matched WHERE $4::timestamptz IS NULL OR pinned<$11::boolean OR (pinned=$11 AND ("updatedAt"<$4 OR ("updatedAt"=$4 AND id>$5)))
         ORDER BY pinned DESC,"updatedAt" DESC,id LIMIT $6)
     SELECT page.*,n.total FROM (SELECT count(*)::int AS total FROM matched) n LEFT JOIN page ON true ORDER BY page.pinned DESC,page."updatedAt" DESC,page.id`,
    [
      owner.userId,
      owner.workspace.id,
      input.query,
      after?.updated ?? null,
      after?.id ?? null,
      input.limit + 1,
      input.kind,
      input.folder ?? null,
      input.state === 'archived',
      input.project ?? null,
      after?.pinned ?? false,
    ],
  )
  const rows = result.rows.filter((row) => row.id)
  const items = rows.slice(0, input.limit).map((row) => ({
    id: row.id,
    employee: row.employee,
    folderId: row.folderId,
    managementRevision: row.managementRevision,
    archived: row.archived,
    pinned: row.pinned,
    isPrimary: row.isPrimary,
    title: row.title,
    ...(input.project ? { includeProjectMemory: row.includeProjectMemory === true } : {}),
    updatedAt: row.updatedAt.toISOString(),
    match: row.match,
  }))
  const last = items.at(-1)
  return {
    items,
    total: result.rows[0]?.total ?? 0,
    next:
      rows.length > input.limit && last
        ? Buffer.from(
            JSON.stringify({ key, pinned: last.pinned, updated: last.updatedAt, id: last.id }),
          ).toString('base64url')
        : null,
  }
}

export function registerConversationDirectory(ctx: Context) {
  ctx.http.route(ctx, 'GET', '/api/work/conversations', async ({ request, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const query = conversationDirectoryQuery.safeParse(Object.fromEntries(url.searchParams))
    if (!query.success) throw new HttpError(400, 'invalid_conversation_directory_query')
    return readDirectory(ctx.database.pool, owner, query.data)
  })
}
