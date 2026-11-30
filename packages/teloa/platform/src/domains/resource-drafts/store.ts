import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type {
  CreateResourceDraft,
  EditResourceDraft,
  ResourceDraft,
  ResourceDraftReceipt,
  ResourceDraftSource,
  ResourceDraftSummary,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { requireConversation } from '../conversations/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'

const fields = `id,revision,status,adopted_team AS "teamId",preparation_id AS "preparationId",title,origin,
  target_team AS "targetTeamId",updated_at AS "updatedAt",position::text AS position`

export async function draft(c: PoolClient, owner: TeamScope, id: string, lock = false) {
  const row = (
    await c.query<ResourceDraft>(
      `SELECT ${fields},document,source,original.source_ref->>'conversationId' AS "originConversationId",
        original.source_ref->>'messageId' AS "originMessageId"
       FROM team_resource_drafts
       LEFT JOIN (SELECT draft_id,source AS source_ref FROM team_resource_draft_editions
         WHERE revision=1 AND source->>'kind'='assistant-message') original ON original.draft_id=team_resource_drafts.id
       WHERE id::text=$1 AND workspace_id=$2 AND owner_id=$3` +
        (lock ? ' FOR UPDATE OF team_resource_drafts' : ''),
      [id, owner.workspace.id, owner.userId],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'resource_draft_missing')
  return row
}
export function draftCursor(value: string | null) {
  if (value !== null && (!/^\d{1,19}$/.test(value) || BigInt(value) > 9223372036854775807n))
    throw new HttpError(400, 'invalid_cursor')
  return value
}
export async function listDrafts(
  c: PoolClient,
  owner: TeamScope,
  team: string | null,
  before: string | null,
  market: { resource: string; history: boolean } | null = null,
) {
  if (team && team !== 'new') await requireFormalTeam(c, owner, team)
  const cursor = draftCursor(before)
  const scope =
    "workspace_id=$1 AND owner_id=$2 AND ($3::text IS NULL OR $3='new' AND target_team IS NULL OR target_team::text=$3)"
  if (market) {
    const definition =
      market.resource === 'remote-mcp'
        ? { kind: 'application', definition: { transport: 'mcp', mcpTransport: 'streamable-http' } }
        : { kind: market.resource === 'employee-template' ? 'employee-template' : 'application' }
    const rows = (
      await c.query<{ item: ResourceDraftSummary; total: number }>(
        `
      WITH matches AS (
        SELECT ${fields},team_resource_drafts.position AS sort_key,count(*) OVER()::integer AS total FROM team_resource_drafts
        WHERE ${scope} AND (status<>'draft')=$5 AND
          COALESCE((CASE WHEN pg_input_is_valid(document,'jsonb') THEN document::jsonb END) @> $6::jsonb,false)=$7
      )
      SELECT to_jsonb(matches)-'sort_key'-'total' AS item,total FROM matches
      WHERE ($4::bigint IS NULL OR sort_key<$4) ORDER BY sort_key DESC LIMIT 51`,
        [
          owner.workspace.id,
          owner.userId,
          team,
          cursor,
          market.history,
          JSON.stringify({ format: 'teloa.team/v1', resources: [definition] }),
          market.resource !== 'other-template',
        ],
      )
    ).rows
    return {
      items: rows.slice(0, 50).map((row) => row.item),
      next: rows.length > 50 ? rows[49]!.item.position : null,
      total: rows[0]?.total ?? 0,
    }
  }
  const rows = (
    await c.query<ResourceDraftSummary>(
      `SELECT ${fields} FROM team_resource_drafts WHERE ${scope} AND ($4::bigint IS NULL OR position<$4)
    ORDER BY team_resource_drafts.position DESC LIMIT 51`,
      [owner.workspace.id, owner.userId, team, cursor],
    )
  ).rows
  return { items: rows.slice(0, 50), next: rows.length > 50 ? rows[49]!.position : null }
}
export function requireDraftRevision(row: ResourceDraft, expected: number) {
  if (row.revision !== expected) throw new HttpError(409, 'resource_draft_changed')
  if (row.status !== 'draft') throw new HttpError(409, 'resource_draft_closed')
}
export async function readDraftRequest(c: PoolClient, owner: TeamScope, requestId: string) {
  const result = await c.query<{
    requestId: string
    digest: string
    receipt: ResourceDraftReceipt
  }>(
    `SELECT req.request_id AS "requestId", req.signature AS digest, req.receipt
     FROM team_draft_requests req JOIN team_resource_drafts d ON d.id=req.draft_id
     WHERE req.workspace_id=$1 AND req.request_id=$2 AND d.owner_id=$3`,
    [owner.workspace.id, requestId, owner.userId],
  )
  return result.rows[0]
}
export async function draftMutation(
  c: PoolClient,
  owner: TeamScope,
  request: string,
  operation: unknown,
  apply: () => Promise<ResourceDraftReceipt>,
) {
  const signature = sha256(canonicalJson(operation))
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,161))', [
    owner.workspace.id + ':' + request,
  ])
  const prior = await readDraftRequest(c, owner, request)
  if (prior) {
    if (prior.digest !== signature) throw new HttpError(409, 'resource_draft_request_changed')
    return prior.receipt
  }
  const receipt = await apply()
  await c.query(
    'INSERT INTO team_draft_requests(workspace_id,request_id,draft_id,signature,receipt) VALUES($1,$2,$3,$4,$5)',
    [owner.workspace.id, request, receipt.id, signature, receipt],
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  return receipt
}
async function readInput(
  c: PoolClient,
  owner: TeamScope,
  input: ResourceDraftSource,
  draftId?: string,
) {
  let document: string
  const source: ResourceDraft['source'] = input.kind === 'manual' ? { kind: 'manual' } : input
  if (input.kind === 'manual') document = input.document
  else {
    let confirmed: { body: string } | undefined
    if (input.kind === 'assistant-message') {
      await requireConversation(c, owner, input.conversationId)
      confirmed = (
        await c.query<{ body: string }>(
          `SELECT m.body FROM conversation_messages m JOIN executions e ON e.id=m.execution_id AND e.reply_id=m.id AND e.state='completed'
      JOIN node_bindings n ON n.node_id=e.node_id AND n.team_id IS NULL WHERE m.conversation_id=$1 AND m.id=$2 AND m.role='assistant'
      AND NOT EXISTS(SELECT 1 FROM employee_conversation_targets t WHERE t.conversation_id=m.conversation_id)`,
          [input.conversationId, input.messageId],
        )
      ).rows[0]
    } else if (draftId) {
      confirmed = (
        await c.query<{ body: string }>(
          `SELECT m.body FROM team_draft_questions q JOIN team_resource_drafts d ON d.id=q.draft_id AND d.revision=q.basis
       JOIN executions e ON e.conversation_id=q.conversation_id AND e.request_id=q.id AND e.state='completed'
       JOIN conversation_messages m ON m.execution_id=e.id AND m.id=e.reply_id AND m.role='assistant'
       WHERE q.id=$1 AND q.draft_id=$2 AND d.owner_id=$3 AND d.workspace_id=$4 AND d.status='draft'`,
          [input.questionId, draftId, owner.userId, owner.workspace.id],
        )
      ).rows[0]
    }
    if (!confirmed) throw new HttpError(404, 'assistant_reply_missing')
    if (input.end <= input.start || input.end > confirmed.body.length)
      throw new HttpError(422, 'invalid_draft_excerpt')
    document = confirmed.body.slice(input.start, input.end)
    if (sha256(document) !== input.digest) throw new HttpError(409, 'draft_excerpt_changed')
  }
  if (Buffer.byteLength(document) > 900000) throw new HttpError(413, 'package_too_large')
  return { document, source }
}
async function saveEdition(c: PoolClient, id: string) {
  await c.query(
    `INSERT INTO team_resource_draft_editions(draft_id,revision,title,source,document)
    SELECT id,revision,title,source,document FROM team_resource_drafts WHERE id=$1`,
    [id],
  )
}
export async function history(
  c: PoolClient,
  owner: TeamScope,
  id: string,
  before: number,
  specific?: number,
) {
  await draft(c, owner, id)
  if (specific !== undefined) {
    const row = (
      await c.query(
        `SELECT draft_id AS "draftId",revision,title,source,document,created_at AS "createdAt" FROM team_resource_draft_editions WHERE draft_id=$1 AND revision=$2`,
        [id, specific],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'draft_edition_missing')
    return row
  }
  const rows = (
    await c.query(
      `SELECT revision,title,source,created_at AS "createdAt" FROM team_resource_draft_editions WHERE draft_id=$1 AND revision<$2 ORDER BY revision DESC LIMIT 51`,
      [id, before],
    )
  ).rows
  return { items: rows.slice(0, 50), next: rows.length > 50 ? rows[49]!.revision : null }
}
export async function createDraft(c: PoolClient, owner: TeamScope, input: CreateResourceDraft) {
  return draftMutation(c, owner, input.requestId, { create: input }, async () => {
    if (input.teamId) await requireFormalTeam(c, owner, input.teamId)
    const { document, source } = await readInput(c, owner, input.source),
      id = randomUUID()
    await c.query(
      `INSERT INTO team_resource_drafts(id,workspace_id,owner_id,target_team,origin,title,document,source)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        id,
        owner.workspace.id,
        owner.userId,
        input.teamId,
        input.origin,
        input.title,
        document,
        source,
      ],
    )
    await saveEdition(c, id)
    return { id, revision: 1, status: 'draft', teamId: null, preparationId: null }
  })
}
export async function editDraft(
  c: PoolClient,
  owner: TeamScope,
  id: string,
  input: EditResourceDraft,
) {
  return draftMutation(c, owner, input.requestId, { edit: id, input }, async () => {
    const row = await draft(c, owner, id, true)
    requireDraftRevision(row, input.expectedRevision)
    const { document, source } = await readInput(c, owner, input.source, id)
    await c.query(
      `UPDATE team_resource_drafts SET revision=revision+1,title=$2,document=$3,source=$4,updated_at=clock_timestamp() WHERE id=$1`,
      [id, input.title, document, source],
    )
    await saveEdition(c, id)
    return { id, revision: row.revision + 1, status: 'draft', teamId: null, preparationId: null }
  })
}
export async function discardDraft(
  c: PoolClient,
  owner: TeamScope,
  id: string,
  input: { requestId: string; expectedRevision: number },
) {
  return draftMutation(c, owner, input.requestId, { discard: id, input }, async () => {
    const row = await draft(c, owner, id, true)
    requireDraftRevision(row, input.expectedRevision)
    await c.query(
      "UPDATE team_resource_drafts SET status='discarded',revision=revision+1,updated_at=clock_timestamp() WHERE id=$1",
      [id],
    )
    return {
      id,
      revision: row.revision + 1,
      status: 'discarded',
      teamId: null,
      preparationId: null,
    }
  })
}
