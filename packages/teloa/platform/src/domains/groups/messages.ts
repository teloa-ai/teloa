import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { GroupHistoryPage, GroupHistoryQuery, GroupMessage, GroupPost } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { attachGroupFiles, messageFiles, withdrawnFiles } from './group-files.ts'
import { messageReactions } from './reactions.ts'
import { attachPublishedArtifacts, messagePublishedArtifacts } from './published-artifacts.ts'
import { groupContainsTeam, groupRecord, requireGroupView, visibleGroups } from './access.ts'

export async function postMessage(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  group: string,
  input: GroupPost,
) {
  const audience = await groupRecord(client, owner, group, true)
  const digest = sha256(
    canonicalJson({
      requestId: input.requestId,
      body: input.body,
      attachments: input.attachments,
      ...(input.publishedArtifacts?.length ? { publishedArtifacts: input.publishedArtifacts } : {}),
      ...(input.reviewedAudience ? { reviewedAudience: input.reviewedAudience } : {}),
      ...(input.files?.length ? { files: input.files } : {}),
      ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
    }),
  )
  const prior = (
    await client.query<{ id: string; position: string; input_digest: string }>(
      'SELECT id,position::text,input_digest FROM discussion_messages WHERE group_id=$1 AND request_id=$2',
      [group, input.requestId],
    )
  ).rows[0]
  if (prior) {
    if (prior.input_digest !== digest) throw new HttpError(409, 'group_request_changed')
    return { id: prior.id, position: prior.position }
  }
  if (input.reviewedAudience) {
    if (input.reviewedAudience.revision !== audience.revision)
      throw new HttpError(409, 'group_changed')
    const current = await client.query(
      'SELECT 1 FROM discussion_groups g WHERE g.id=$1 AND g.workspace_id=$2 AND ' +
        groupContainsTeam,
      [group, owner.workspace.id, input.reviewedAudience.teamId],
    )
    if (!current.rowCount) throw new HttpError(409, 'group_changed')
  }
  if (input.replyToMessageId) {
    const source = await client.query(
      'SELECT id FROM discussion_messages WHERE group_id=$1 AND id=$2',
      [group, input.replyToMessageId],
    )
    if (!source.rowCount) throw new HttpError(404, 'group_message_not_found')
  }
  for (const ref of input.attachments) {
    await ctx.materials.document(client, owner, ref.documentId)
    await ctx.materials.version(client, ref.documentId, ref.version)
  }
  const id = randomUUID(),
    { rows } = await client.query<{ position: string }>(
      'UPDATE discussion_groups SET last_position=last_position+1 WHERE id=$1 RETURNING last_position::text AS position',
      [group],
    )
  const position = rows[0]!.position
  await client.query(
    'INSERT INTO discussion_messages(id,group_id,position,author_id,body,request_id,input_digest,reply_to_id)VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
    [
      id,
      group,
      position,
      owner.userId,
      input.body,
      input.requestId,
      digest,
      input.replyToMessageId ?? null,
    ],
  )
  if (input.files?.length) await attachGroupFiles(client, group, id, input.files)
  if (input.publishedArtifacts?.length)
    await attachPublishedArtifacts(client, owner, id, input.publishedArtifacts)
  for (const ref of input.attachments)
    await client.query(
      'INSERT INTO discussion_attachments(id,message_id,document_id,version)VALUES($1,$2,$3,$4)',
      [randomUUID(), id, ref.documentId, ref.version],
    )
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'groupChanged', groupId: group })
  return { id, position }
}
export async function groupHistory(
  client: PoolClient,
  owner: TeamScope,
  group: string,
  query: GroupHistoryQuery,
): Promise<GroupHistoryPage> {
  const actor = query.asEmployee ?? null
  const { announcement } = await requireGroupView(client, owner, group, actor)
  let before = query.before
  if (query.throughMessage) {
    const target = await client.query<{ position: string }>(
      visibleGroups +
        ' SELECT (position + 1)::text AS position FROM visible_messages WHERE group_id=$4 AND id=$5',
      [owner.workspace.id, owner.userId, actor, group, query.throughMessage],
    )
    if (!target.rows[0]) throw new HttpError(404, 'group_message_not_found')
    before = target.rows[0].position
  }
  const increasing = query.after !== undefined,
    order = increasing ? 'ASC' : 'DESC',
    sign = increasing ? '>' : '<'
  const { rows } = await client.query<GroupMessage & { hasOpposite: boolean }>(
    visibleGroups +
      `, page AS(
     SELECT m.* FROM visible_messages m WHERE m.group_id=$4 AND ($5::bigint IS NULL OR m.position ` +
      sign +
      ` $5)
     AND strpos(lower(m.body),lower($6))>0 ORDER BY m.position ` +
      order +
      ` LIMIT $7
   ) SELECT m.id,m.position::text,m.body,m.created_at AS "createdAt",
   ($5::bigint IS NOT NULL AND EXISTS (SELECT 1 FROM visible_messages other WHERE other.group_id=$4
     AND other.position ${increasing ? '<=' : '>='} $5 AND strpos(lower(other.body),lower($6))>0)) AS "hasOpposite",
   jsonb_build_object('kind',CASE WHEN m.employee_id IS NULL THEN 'owner' ELSE 'employee' END,'id',m.author_id,'name',e.name) AS author,
   COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'documentId',a.document_id,'version',a.version,'title',v.title,'digest',v.digest) ORDER BY a.id) FROM discussion_attachments a
   JOIN material_versions v ON v.document_id=a.document_id AND v.version=a.version WHERE a.message_id=m.id AND a.active),'[]'::jsonb) AS attachments,
   ` +
      messageFiles +
      ` AS files, ` +
      withdrawnFiles +
      ` AS "hasWithdrawnFile", ` +
      messagePublishedArtifacts +
      ` AS "publishedArtifacts", ` +
      messageReactions +
      ` AS reactions,
   CASE WHEN source.id IS NOT NULL THEN jsonb_build_object('id',source.id,'excerpt',left(source.body,1000),
     'author',jsonb_build_object('kind',CASE WHEN source.employee_id IS NULL THEN 'owner' ELSE 'employee' END,'name',source_employee.name)) END AS "replyTo"
   FROM page m LEFT JOIN team_employees e ON e.id=m.employee_id
   LEFT JOIN visible_messages source ON source.id=m.reply_to_id AND source.group_id=m.group_id
   LEFT JOIN team_employees source_employee ON source_employee.id=source.employee_id ORDER BY m.position ` +
      order,
    [
      owner.workspace.id,
      owner.userId,
      actor,
      group,
      query.after ?? before ?? null,
      query.q,
      query.limit + 1,
    ],
  )
  const hasMore = rows.length > query.limit
  const messages: GroupMessage[] = []
  let hasOpposite = false
  for (const { hasOpposite: opposite, ...message } of rows.slice(0, query.limit)) {
    hasOpposite ||= opposite
    messages.push(message)
  }
  if (!increasing) messages.reverse()
  return {
    messages,
    announcement,
    hasMore,
    hasOlder: increasing ? hasOpposite : hasMore,
    hasNewer: increasing ? hasMore : hasOpposite,
  }
}
export async function groupAttachment(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  group: string,
  id: string,
  employee: string | null,
) {
  await requireGroupView(client, owner, group, employee)
  const row = (
    await client.query<{ document_id: string; version: number }>(
      visibleGroups +
        ` SELECT a.document_id,a.version FROM visible_messages m JOIN discussion_attachments a ON a.message_id=m.id
    WHERE m.group_id=$4 AND a.id::text=$5 AND a.active`,
      [owner.workspace.id, owner.userId, employee, group, id],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'group_attachment_not_found')
  await ctx.materials.document(client, owner, row.document_id)
  return ctx.materials.content(await ctx.materials.version(client, row.document_id, row.version))
}
export async function withdrawAttachment(
  client: PoolClient,
  owner: TeamScope,
  group: string,
  id: string,
) {
  await groupRecord(client, owner, group, true)
  const result = await client.query(
    `UPDATE discussion_attachments a SET active=false FROM discussion_messages m WHERE m.id=a.message_id AND m.group_id=$1 AND a.id::text=$2 RETURNING a.id`,
    [group, id],
  )
  if (!result.rowCount) throw new HttpError(404, 'group_attachment_not_found')
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'groupChanged', groupId: group })
  return { withdrawn: true }
}

export async function readMemorySource(
  client: PoolClient,
  owner: TeamScope,
  group: string,
  message: string,
  employee: string | null,
) {
  await requireGroupView(client, owner, group, employee)
  const { rows } = await client.query<{ body: string }>(
    visibleGroups + ' SELECT body FROM visible_messages WHERE id=$4 AND group_id=$5',
    [owner.workspace.id, owner.userId, employee, message, group],
  )
  if (!rows[0]) throw new HttpError(404, 'group_message_not_visible')
  return rows[0].body
}
