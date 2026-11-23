import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  OpenSideChat,
  ReturnSideText,
  SideChatSummary,
  SideMessage,
  SideSource,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { requireWritableConversation, saveExecutionMessage } from '../conversations/index.ts'
import { requireActiveParent } from '../employee-dialogues/index.ts'
import { selection } from '../environments/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { groupRecord, postGroupMessage } from '../groups/index.ts'
import { parentColumn, privateGroupTarget, requireParent, type SideParent } from './parent.ts'
import { terminalRow } from '../terminals/index.ts'

type SideRow = SideChatSummary & {
  teamId: string | null
  employeeId: string | null
  position: string
}
const columns = `s.id,s.origin AS source,s.quote,s.created_at AS "createdAt",s.environment_id AS "environmentId",
  s.team_id AS "teamId",s.employee_id AS "employeeId",s.position::text AS position`
// Reopening a saved answer needs no live Node. A file quotation still requires the pairing that supplied it.
const conversationVisible = ` FROM side_chats s JOIN main_conversations p ON p.id=s.parent_id JOIN conversations v ON v.id=s.id AND v.is_side
  WHERE p.id::text=$1 AND p.owner_id=$2 AND p.workspace_id=$3 AND v.owner_id=p.owner_id AND v.workspace_id=p.workspace_id
  AND (s.team_id IS NULL OR EXISTS(SELECT 1 FROM visible_teams t WHERE t.id=s.team_id AND t.workspace_id=p.workspace_id))
  AND (s.origin->>'kind' = 'message' OR EXISTS(SELECT 1 FROM node_bindings n WHERE n.environment_id=s.environment_id
    AND n.owner_id=v.owner_id AND n.workspace_id=v.workspace_id AND n.team_id IS NOT DISTINCT FROM s.team_id AND n.revoked_at IS NULL FOR SHARE OF n))
  AND (s.origin->>'kind' <> 'message' OR EXISTS(SELECT 1 FROM conversation_messages m WHERE m.conversation_id=s.parent_id
    AND m.id=(s.origin->>'messageId')::uuid AND strpos(m.body,s.quote)>0))`
const groupVisible = ` FROM side_chats s JOIN discussion_groups p ON p.id=s.group_id JOIN conversations v ON v.id=s.id AND v.is_side
  WHERE p.id::text=$1 AND p.owner_id=$2 AND p.workspace_id=$3 AND v.owner_id=p.owner_id AND v.workspace_id=p.workspace_id
  AND EXISTS(SELECT 1 FROM discussion_messages m WHERE m.group_id=p.id AND m.id=(s.origin->>'messageId')::uuid AND strpos(m.body,s.quote)>0)`
const visible = (parent: SideParent) =>
  parent.kind === 'group' ? groupVisible : conversationVisible
function summary({ id, environmentId, quote, createdAt, source }: SideRow): SideChatSummary {
  return { id, environmentId, quote, createdAt, source }
}
export function sideCursor(value: string | null) {
  if (
    value !== null &&
    (!/^(0|[1-9]\d{0,18})$/.test(value) || BigInt(value) > 9223372036854775807n)
  )
    throw new HttpError(400, 'invalid_side_cursor')
  return value
}
export async function sideRow(c: PoolClient, owner: TeamScope, parent: SideParent, id: string) {
  const { rows } = await c.query<SideRow>(
    'SELECT ' + columns + visible(parent) + ' AND s.id::text=$4 FOR SHARE OF p,v',
    [parent.id, owner.userId, owner.workspace.id, id],
  )
  if (!rows[0]) throw new HttpError(404, 'side_chat_unavailable')
  return rows[0]
}
export async function listSides(
  c: PoolClient,
  owner: TeamScope,
  parent: SideParent,
  before: string | null,
) {
  await requireParent(c, owner, parent)
  const { rows } = await c.query<SideRow>(
    'SELECT ' +
      columns +
      visible(parent) +
      ' AND ($4::bigint IS NULL OR s.position<$4) ORDER BY s.position DESC LIMIT 51',
    [parent.id, owner.userId, owner.workspace.id, before],
  )
  const page = rows.slice(0, 50)
  return {
    chats: page.map(summary),
    next: rows.length > page.length ? page.at(-1)!.position : null,
  }
}
async function openingTarget(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  parent: SideParent,
  source: SideSource,
) {
  if (parent.kind === 'group') {
    if (source.kind !== 'message') throw new HttpError(422, 'group_message_required')
    return privateGroupTarget(ctx, c, owner)
  }
  const place = await selection(c, owner, parent.id)
  if (source.kind === 'message') {
    const found = await c.query(
      'SELECT 1 FROM conversation_messages WHERE conversation_id=$1 AND id=$2',
      [parent.id, source.messageId],
    )
    if (!found.rowCount) throw new HttpError(404, 'side_source_unavailable')
  }
  if (source.kind === 'terminal') {
    const terminal = await terminalRow(c, owner, parent.id, source.terminalId)
    if (terminal.environmentId !== source.environmentId || terminal.state !== 'opened')
      throw new HttpError(404, 'side_source_unavailable')
  }
  const environment = source.kind === 'message' ? place.environmentId : source.environmentId
  if (!place.fixed)
    return {
      target: await ctx.nodes.registry.assistantTarget(c, owner, environment),
      employeeId: null,
    }
  if (!place.teamId || !environment || environment !== place.environmentId)
    throw new HttpError(409, 'employee_environment_fixed')
  if (place.employee) await requireActiveParent(c, owner, parent.id)
  const employee =
    place.employee ??
    (
      await c.query<{ id: string }>(
        `SELECT a.employee_id AS id FROM work_tasks t JOIN work_assignments a ON a.task_id=t.id
    JOIN visible_teams d ON d.id=t.team_id AND d.workspace_id=$3 WHERE t.conversation_id=$1 AND t.team_id=$2`,
        [parent.id, place.teamId, owner.workspace.id],
      )
    ).rows[0]
  if (!employee) throw new HttpError(404, 'side_source_unavailable')
  return {
    target: await ctx.nodes.registry.boundTarget(c, owner, environment, place.teamId),
    employeeId: employee.id,
  }
}
export async function openSide(
  ctx: Context,
  owner: TeamScope,
  parent: SideParent,
  input: OpenSideChat,
  recheck: () => Promise<unknown>,
) {
  const { requestId, source, quote } = input,
    proof = sha256(canonicalJson({ source, quote }))
  async function existing(c: PoolClient) {
    await requireParent(c, owner, parent)
    const result = (
      await c.query<{ id: string; proof: string }>(
        'SELECT id,proof FROM side_chats WHERE ' + parentColumn(parent) + '=$1 AND request_id=$2',
        [parent.id, requestId],
      )
    ).rows[0]
    if (!result) return
    if (result.proof !== proof) throw new HttpError(409, 'request_conflict')
    return summary(await sideRow(c, owner, parent, result.id))
  }
  const prepared = await ctx.database.transaction(async (c) => {
    const previous = await existing(c)
    if (previous) return { previous }
    return openingTarget(ctx, c, owner, parent, source)
  })
  if ('previous' in prepared) return prepared.previous
  if (
    source.kind === 'terminal' &&
    !(await ctx.nodes.terminals.quote(prepared.target.nodeId, source.terminalId, quote))
  ) {
    throw new HttpError(409, 'side_selection_changed')
  }
  if (source.kind === 'file') {
    const part = await ctx.nodes.readWorkingFile(prepared.target.nodeId, {
      path: source.path,
      version: source.version,
      offset: source.offset,
      limit: Buffer.byteLength(quote),
      exactPath: true,
    })
    if (
      part.info.path !== source.path ||
      part.info.version !== source.version ||
      !part.bytes.equals(Buffer.from(quote))
    )
      throw new HttpError(409, 'side_selection_changed')
  }
  await recheck()
  return ctx.database.transaction(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      parent.id + ':side:' + requestId,
    ])
    const previous = await existing(c)
    if (previous) return previous
    const { target, employeeId } = await openingTarget(ctx, c, owner, parent, source)
    if (target.nodeId !== prepared.target.nodeId || employeeId !== prepared.employeeId)
      throw new HttpError(409, 'context_environment_changed')
    if (source.kind === 'message') {
      const match = await c.query(
        parent.kind === 'group'
          ? 'SELECT 1 FROM discussion_messages WHERE group_id=$1 AND id=$2 AND strpos(body,$3)>0 FOR SHARE'
          : 'SELECT 1 FROM conversation_messages WHERE conversation_id=$1 AND id=$2 AND strpos(body,$3)>0 FOR SHARE',
        [parent.id, source.messageId, quote],
      )
      if (!match.rowCount) throw new HttpError(409, 'side_selection_changed')
    }
    const id = randomUUID()
    await c.query(
      'INSERT INTO conversations(id,owner_id,workspace_id,is_side)VALUES($1,$2,$3,true)',
      [id, owner.userId, owner.workspace.id],
    )
    await c.query(
      `INSERT INTO side_chats(id,${parentColumn(parent)},request_id,proof,origin,quote,environment_id,team_id,employee_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        id,
        parent.id,
        requestId,
        proof,
        source,
        quote,
        target.environmentId,
        target.teamId,
        employeeId,
      ],
    )
    return summary(await sideRow(c, owner, parent, id))
  })
}
export async function sideHistory(
  c: PoolClient,
  owner: TeamScope,
  parent: SideParent,
  id: string,
  before: string | null,
) {
  const chat = summary(await sideRow(c, owner, parent, id))
  const { rows } = await c.query<SideMessage>(
    'SELECT id,role,body,sequence::text AS cursor FROM conversation_messages WHERE conversation_id=$1 AND ($2::bigint IS NULL OR sequence<$2) ORDER BY sequence DESC LIMIT 101',
    [id, before],
  )
  const latest =
    (
      await c.query<{ id: string; state: string; reason: string | null }>(
        `SELECT e.id,e.state,e.review_reason AS reason FROM executions e
    JOIN conversation_messages m ON m.id=e.input_id WHERE e.conversation_id=$1 ORDER BY m.sequence DESC LIMIT 1`,
        [id],
      )
    ).rows[0] ?? null
  const messages = rows.slice(0, 100).reverse()
  return {
    chat,
    messages,
    next: rows.length > messages.length ? messages[0]!.cursor : null,
    latest,
  }
}
export async function returnText(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  parent: SideParent,
  id: string,
  input: ReturnSideText,
) {
  if (parent.kind === 'group') await groupRecord(c, owner, parent.id, true)
  await sideRow(c, owner, parent, id)
  const group = parent.kind === 'group'
  const receipts = group ? 'group_side_returns' : 'side_returns'
  const column = parentColumn(parent)
  const proof = sha256(canonicalJson({ id, messageId: input.messageId, text: input.text }))
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    parent.id + ':return:' + input.requestId,
  ])
  const prior = (
    await c.query<{ proof: string; messageId: string }>(
      'SELECT proof,message_id AS "messageId" FROM ' +
        receipts +
        ' WHERE ' +
        column +
        '=$1 AND request_id=$2',
      [parent.id, input.requestId],
    )
  ).rows[0]
  if (prior) {
    if (prior.proof !== proof) throw new HttpError(409, 'request_conflict')
    return { messageId: prior.messageId }
  }
  if (!group) {
    await requireActiveParent(c, owner, parent.id)
    await requireWritableConversation(c, parent.id)
  }
  const found = await c.query(
    'SELECT 1 FROM conversation_messages WHERE conversation_id=$1 AND id=$2 AND strpos(body,$3)>0 FOR SHARE',
    [id, input.messageId, input.text],
  )
  if (!found.rowCount) throw new HttpError(409, 'side_selection_changed')
  let messageId: string
  if (group) {
    const posted = await postGroupMessage(ctx, c, owner, parent.id, {
      requestId: randomUUID(),
      body: input.text,
      attachments: [],
    })
    messageId = posted.id
  } else {
    messageId = randomUUID()
    await saveExecutionMessage(c, {
      id: messageId,
      conversationId: parent.id,
      workspaceId: owner.workspace.id,
      executionId: null,
      role: 'user',
      text: input.text,
    })
  }
  await c.query(
    'INSERT INTO ' +
      receipts +
      '(' +
      column +
      ',request_id,side_id,proof,message_id)VALUES($1,$2,$3,$4,$5)',
    [parent.id, input.requestId, id, proof, messageId],
  )
  if (!group)
    await c.query(
      `UPDATE side_returns received SET employee_context=CASE WHEN s.origin->>'kind' IN ('file','terminal')
      THEN 'environment:'||s.environment_id::text||':'||coalesce(member.membership_id::text,'') ELSE coalesce(used.context_digest,earlier.employee_context) END
    FROM side_chats s JOIN employee_dialogues d ON d.conversation_id=s.parent_id
    LEFT JOIN project_members member ON member.project_id=d.project_id AND member.employee_id=d.employee_id
    LEFT JOIN conversation_messages original ON original.conversation_id=s.parent_id AND original.id=(s.origin->>'messageId')::uuid
    LEFT JOIN employee_dialogue_inputs used ON used.execution_id=original.execution_id
    LEFT JOIN side_returns earlier ON earlier.message_id=original.id AND earlier.parent_id=s.parent_id
    WHERE received.message_id=$1 AND received.side_id=s.id`,
      [messageId],
    )
  return { messageId }
}
