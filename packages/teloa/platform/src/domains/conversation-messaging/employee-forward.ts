import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  employeeForwardInput,
  recordReferenceParts,
  type EmployeeForwardInput,
  type EmployeeForwardReceipt,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { requireConversation } from '../conversations/index.ts'
import { openDialogue, startEmployeeDialogue } from '../employee-dialogues/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

type SourceFile = { id: string; bytes: number; digest: string; name: string; mediaType: string }
type ForwardPlan = {
  source_id: string
  destination_id: string
  team_id: string
  employee_id: string
  proof: string
  attachment_ids: string[]
}
type ExecutionReceipt = Pick<
  EmployeeForwardReceipt,
  'executionId' | 'inputMessageId' | 'replyMessageId'
>

async function selected(
  c: PoolClient,
  owner: TeamScope,
  conversation: string,
  selection: EmployeeForwardInput['parts'],
) {
  await requireConversation(c, owner, conversation)
  const original = await c.query<{ id: string; body: string }>(
    `SELECT m.id,m.body FROM conversation_messages m JOIN conversations chat ON chat.id=m.conversation_id
     WHERE chat.id=$1 AND m.id=ANY($2::uuid[]) AND NOT chat.is_side
       AND NOT EXISTS(SELECT 1 FROM employee_dialogues d WHERE d.conversation_id=chat.id)
     FOR SHARE OF chat,m`,
    [conversation, selection.map((part) => part.messageId)],
  )
  if (original.rowCount !== selection.length) throw new HttpError(404, 'forward_source_not_found')
  const files: SourceFile[] = []
  const chunks = []
  for (const part of selection) {
    const body = original.rows.find((message) => message.id === part.messageId)!.body
    if (sha256(Buffer.from(body)) !== part.digest || part.end > body.length)
      throw new HttpError(409, 'forward_source_changed')
    if (part.start !== part.end) chunks.push(body.slice(part.start, part.end))
    if (part.files.length) {
      const rows = (
        await c.query<SourceFile>(
          `SELECT file_id AS id,bytes,digest,name,media_type AS "mediaType" FROM conversation_attachment_uploads
           WHERE conversation_id=$1 AND message_id=$2 AND file_id=ANY($3::uuid[]) AND complete FOR SHARE`,
          [conversation, part.messageId, part.files],
        )
      ).rows
      if (rows.length !== part.files.length) throw new HttpError(409, 'forward_attachment_changed')
      files.push(...part.files.map((id) => rows.find((row) => row.id === id)!))
    }
  }
  const text = chunks.join('\n\n')
  if (
    (!text.trim() && !files.length) ||
    Buffer.byteLength(text) > 64000 ||
    text.includes('\0') ||
    text !== Buffer.from(text).toString('utf8') ||
    recordReferenceParts(text).some((part) => part.reference)
  )
    throw new HttpError(422, 'invalid_forward_excerpt')
  return { text, files }
}

async function planFor(c: PoolClient, owner: TeamScope, requestId: string) {
  return (
    await c.query<ForwardPlan>(
      'SELECT source_id,destination_id,team_id,employee_id,proof,attachment_ids FROM employee_forward_requests WHERE workspace_id=$1 AND request_id=$2',
      [owner.workspace.id, requestId],
    )
  ).rows[0]
}

async function accepted(c: PoolClient, plan: ForwardPlan, requestId: string) {
  const execution = (
    await c.query<ExecutionReceipt>(
      `SELECT id AS "executionId",input_id AS "inputMessageId",reply_id AS "replyMessageId" FROM executions
     WHERE conversation_id=$1 AND request_id=$2 AND task_id IS NULL`,
      [plan.destination_id, requestId],
    )
  ).rows[0]
  return (
    execution && {
      ...execution,
      requestId,
      proof: plan.proof,
      sourceConversationId: plan.source_id,
      conversationId: plan.destination_id,
      teamId: plan.team_id,
      employeeId: plan.employee_id,
    }
  )
}

async function stage(c: PoolClient, destination: string, files: SourceFile[]) {
  const ids = []
  for (const file of files) {
    const id = randomUUID()
    await c.query(
      `INSERT INTO conversation_attachment_uploads(id,file_id,conversation_id,request_id,name,media_type,bytes,digest,parts_clean)
       VALUES($1,$2,$3,$1,$4,$5,$6,$7,true)`,
      [id, randomUUID(), destination, file.name, file.mediaType, file.bytes, file.digest],
    )
    ids.push(id)
  }
  return ids
}

const lockKey = (owner: TeamScope, requestId: string) =>
  owner.workspace.id + ':employee-forward:' + requestId

export function mountEmployeeForward(ctx: Context) {
  const path = '/conversations/:id/employee-forwards'
  ctx.http.route(ctx, 'GET', path + '/:requestId', async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const key = employeeForwardInput.shape.requestId.safeParse(params.requestId),
      source = params.id!
    if (!key.success) throw new HttpError(422, 'invalid_employee_forward')
    return ctx.database.transaction(async (c) => {
      await requireConversation(c, owner, source)
      await c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))', [
        lockKey(owner, key.data),
      ])
      const plan = await planFor(c, owner, key.data)
      if (plan?.source_id !== source) throw new HttpError(404, 'employee_forward_not_found')
      const receipt = await accepted(c, plan, key.data)
      return receipt
        ? { state: 'accepted', receipt }
        : { state: 'pending', requestId: key.data, proof: plan.proof }
    })
  })

  ctx.http.route(
    ctx,
    'POST',
    path,
    async ({ request, params, url }): Promise<EmployeeForwardReceipt> => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      const checked = employeeForwardInput.safeParse(await jsonBody(request))
      if (!checked.success) throw new HttpError(422, 'invalid_employee_forward')
      const input = checked.data,
        source = params.id!,
        { requestId, teamId, employeeId } = input
      const proof = sha256(canonicalJson([source, input]))
      const preparation = await ctx.database.transaction(async (c) => {
        await requireConversation(c, owner, source)
        await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          lockKey(owner, requestId),
        ])
        const prior = await planFor(c, owner, requestId)
        if (prior && (prior.source_id !== source || prior.proof !== proof))
          throw new HttpError(409, 'employee_forward_changed')
        if (prior) {
          const receipt = await accepted(c, prior, requestId)
          if (receipt) return { receipt }
        }
        const payload = await selected(c, owner, source, input.parts)
        const destination =
          prior?.destination_id ??
          (
            await openDialogue(c, owner, teamId, employeeId, {
              requestId: randomUUID(),
              mode: 'new',
            })
          ).id
        if (prior) return { destination, payload }
        const ids = await stage(c, destination, payload.files)
        await c.query(
          `INSERT INTO employee_forward_requests(workspace_id,request_id,source_id,destination_id,team_id,employee_id,proof,attachment_ids)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
          [owner.workspace.id, requestId, source, destination, teamId, employeeId, proof, ids],
        )
        return { destination, payload }
      })
      if (preparation.receipt) return preparation.receipt
      const { destination, payload } = preparation
      const ids = await ctx.database.transaction(async (c) => {
        await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          lockKey(owner, requestId),
        ])
        const current = (await planFor(c, owner, requestId))!
        const { rows } = await c.query<{ id: string; file_id: string; complete: boolean }>(
          `SELECT id,file_id,complete FROM conversation_attachment_uploads
         WHERE conversation_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE`,
          [destination, current.attachment_ids],
        )
        let ids = current.attachment_ids
        if (rows.length !== ids.length) {
          // Unclaimed copies expire like other uploads. A retry of the same confirmation can prepare them again.
          ids = await stage(c, destination, payload.files)
          await c.query(
            'UPDATE employee_forward_requests SET attachment_ids=$3 WHERE workspace_id=$1 AND request_id=$2',
            [owner.workspace.id, requestId, ids],
          )
          const copyRows = await c.query<{ id: string; file_id: string; complete: boolean }>(
            'SELECT id,file_id,complete FROM conversation_attachment_uploads WHERE id=ANY($1::uuid[])',
            [ids],
          )
          rows.splice(0, rows.length, ...copyRows.rows)
        }
        for (const [position, id] of ids.entries()) {
          const row = rows.find((candidate) => candidate.id === id)!
          if (!row.complete)
            await ctx.files.content.duplicate(payload.files[position]!, row.file_id)
        }
        if (ids.length)
          await c.query(
            'UPDATE conversation_attachment_uploads SET complete=true,touched_at=now() WHERE id=ANY($1::uuid[]) AND message_id IS NULL',
            [ids],
          )
        return ids
      })
      const run = await startEmployeeDialogue(
        ctx,
        owner,
        destination,
        { requestId, text: payload.text, ...(ids.length && { attachments: ids }) },
        async (c) => {
          await selected(c, owner, source, input.parts)
        },
      )
      return {
        requestId,
        proof,
        sourceConversationId: source,
        teamId,
        employeeId,
        conversationId: destination,
        executionId: run.executionId,
        inputMessageId: run.inputMessageId,
        replyMessageId: run.replyMessageId,
      }
    },
  )
}
