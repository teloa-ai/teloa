import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { GroupReplyDraft, GroupReplyEdit, GroupReplyAnswer } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { groupRecord, postGroupMessage } from '../groups/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'

type Receipt = Pick<GroupReplyDraft, 'id' | 'revision' | 'state' | 'sentMessageId'>
export async function readDraft(
  c: PoolClient,
  owner: TeamScope,
  group: string,
  id: string,
  lock = false,
) {
  const row = (
    await c.query<Omit<GroupReplyDraft, 'bodyDigest'>>(
      `SELECT d.id,d.group_id AS "groupId",g.name AS "groupName",m.id AS "sourceMessageId",m.body AS "sourceText",
     d.state,d.body,d.reason,d.revision,d.sent_message_id AS "sentMessageId",sent.position::text AS "sentPosition"
    FROM group_reply_drafts d JOIN discussion_groups g ON g.id=d.group_id AND g.workspace_id=d.workspace_id AND g.owner_id=d.owner_id
    JOIN discussion_messages m ON m.group_id=g.id AND m.id=d.source_message_id LEFT JOIN discussion_messages sent ON sent.id=d.sent_message_id AND sent.group_id=g.id
    WHERE d.id::text=$1 AND d.group_id::text=$2 AND d.workspace_id=$3 AND d.owner_id=$4` +
        (lock ? ' FOR UPDATE OF d' : ''),
      [id, group, owner.workspace.id, owner.userId],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'reply_draft_not_found')
  return { ...row, bodyDigest: sha256(row.body) }
}
export async function sourceMessage(
  c: PoolClient,
  owner: TeamScope,
  group: string,
  message: string,
  write = false,
) {
  await groupRecord(c, owner, group, write)
  const row = (
    await c.query<{ body: string }>(
      'SELECT body FROM discussion_messages WHERE group_id=$1 AND id::text=$2',
      [group, message],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'group_message_not_found')
  if (!row.body.trim()) throw new HttpError(409, 'reply_source_has_no_text')
  return row
}
const answerQuery = `SELECT q.id,q.request_id AS "requestId",q.basis,q.instruction,coalesce(e.state,'not-started') AS state,m.body
 FROM group_reply_questions q LEFT JOIN executions e ON e.conversation_id=q.conversation_id AND e.request_id=q.id
 LEFT JOIN conversation_messages m ON m.id=e.reply_id AND m.execution_id=e.id AND e.state='completed' WHERE q.draft_id=$1`
export async function answer(c: PoolClient, draft: string, id?: string) {
  return (
    (
      await c.query<GroupReplyAnswer>(
        answerQuery + (id ? ' AND q.id=$2' : '') + ' ORDER BY q.position DESC LIMIT 1',
        id ? [draft, id] : [draft],
      )
    ).rows[0] ?? null
  )
}
async function priorWrite(c: PoolClient, owner: TeamScope, request: string, digest: string) {
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    owner.workspace.id + ':group-reply:' + request,
  ])
  const prior = (
    await c.query<{ digest: string; receipt: Receipt }>(
      'SELECT digest,receipt FROM group_reply_requests WHERE workspace_id=$1 AND request_id=$2',
      [owner.workspace.id, request],
    )
  ).rows[0]
  if (prior && prior.digest !== digest) throw new HttpError(409, 'reply_request_changed')
  return prior?.receipt
}
async function record(
  c: PoolClient,
  owner: TeamScope,
  request: string,
  digest: string,
  draft: Receipt,
) {
  const { id, revision, state, sentMessageId } = draft,
    receipt = { id, revision, state, sentMessageId }
  await c.query(
    'INSERT INTO group_reply_requests(workspace_id,request_id,digest,draft_id,receipt)VALUES($1,$2,$3,$4,$5)',
    [owner.workspace.id, request, digest, id, receipt],
  )
  return receipt
}
async function edition(c: PoolClient, owner: TeamScope, id: string) {
  await c.query(
    'INSERT INTO group_reply_editions(draft_id,revision,body,state,reason)SELECT id,revision,body,state,reason FROM group_reply_drafts WHERE id=$1',
    [id],
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'privateReplyDraftChanged' })
}
export async function openDraft(
  c: PoolClient,
  owner: TeamScope,
  group: string,
  source: string,
  request: string,
  initialBody?: string,
) {
  const digest = sha256(canonicalJson(['open', group, source, initialBody ?? null])),
    prior = await priorWrite(c, owner, request, digest)
  await sourceMessage(c, owner, group, source, true)
  if (prior) return prior
  let row = (
    await c.query<Receipt & { body: string }>(
      `SELECT id,state,revision,body,sent_message_id AS "sentMessageId" FROM group_reply_drafts WHERE source_message_id=$1 AND owner_id=$2 AND state<>'sent'`,
      [source, owner.userId],
    )
  ).rows[0]
  if (row && initialBody !== undefined && initialBody !== row.body)
    throw new HttpError(409, 'reply_revision_changed')
  if (!row) {
    const id = randomUUID()
    row = (
      await c.query<Receipt & { body: string }>(
        `INSERT INTO group_reply_drafts(id,workspace_id,owner_id,group_id,source_message_id,body)VALUES($1,$2,$3,$4,$5,$6)
    RETURNING id,state,revision,body,sent_message_id AS "sentMessageId"`,
        [id, owner.workspace.id, owner.userId, group, source, initialBody ?? ''],
      )
    ).rows[0]!
    await edition(c, owner, id)
  }
  return record(c, owner, request, digest, row)
}
export function requireRevision(draft: GroupReplyDraft, expected: number) {
  if (draft.state === 'sent') throw new HttpError(409, 'reply_already_sent')
  if (draft.revision !== expected) throw new HttpError(409, 'reply_revision_changed')
}
export async function changeDraft(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  group: string,
  id: string,
  input: GroupReplyEdit,
) {
  const { requestId, expectedRevision, change } = input,
    digest = sha256(canonicalJson([id, group, expectedRevision, change]))
  const prior = await priorWrite(c, owner, requestId, digest)
  await groupRecord(c, owner, group, true)
  const draft = await readDraft(c, owner, group, id, true)
  if (prior) return prior
  requireRevision(draft, expectedRevision)
  let message: string | null = null
  if (change.kind === 'send') {
    if (draft.state !== 'draft' || !draft.body || draft.bodyDigest !== change.bodyDigest)
      throw new HttpError(409, 'reply_confirmation_changed')
    message = (
      await postGroupMessage(ctx, c, owner, group, {
        requestId: randomUUID(),
        body: draft.body,
        attachments: [],
      })
    ).id
  }
  const state = change.kind === 'send' ? 'sent' : change.kind === 'return' ? 'returned' : 'draft'
  const current = (
    await c.query<Receipt>(
      `UPDATE group_reply_drafts SET body=$2,reason=$3,state=$4,sent_message_id=$5,revision=revision+1
  WHERE id=$1 RETURNING id,revision,state,sent_message_id AS "sentMessageId"`,
      [
        id,
        change.kind === 'edit' ? change.body : draft.body,
        change.kind === 'return' ? change.reason : null,
        state,
        message,
      ],
    )
  ).rows[0]!
  await edition(c, owner, id)
  return record(c, owner, requestId, digest, current)
}
