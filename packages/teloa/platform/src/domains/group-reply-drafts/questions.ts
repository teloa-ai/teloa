import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { AskGroupReply } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { primaryAssistantEnvironment } from '../environments/index.ts'
import { runPrivateQuestion } from '../executions/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { readDraft, requireRevision, answer } from './store.ts'

export async function askReply(
  ctx: Context,
  owner: TeamScope,
  group: string,
  id: string,
  input: AskGroupReply,
) {
  const { requestId, expectedRevision, instruction } = input
  const digest = sha256(canonicalJson([id, group, expectedRevision, instruction]))
  const job = await ctx.database.transaction(async (c) => {
    const draft = await readDraft(c, owner, group, id, true)
    const prior = (
      await c.query<{ id: string; conversation: string; environment: string; digest: string }>(
        'SELECT id,conversation_id AS conversation,environment_id AS environment,digest FROM group_reply_questions WHERE draft_id=$1 AND request_id=$2',
        [id, requestId],
      )
    ).rows[0]
    if (prior) {
      if (prior.digest !== digest) throw new HttpError(409, 'reply_request_changed')
      return prior
    }
    requireRevision(draft, expectedRevision)
    const env = await primaryAssistantEnvironment(c, owner),
      target = await ctx.nodes.registry.assistantTarget(c, owner, env)
    if (!ctx.nodes.online(target.nodeId)) throw new HttpError(503, 'node_offline')
    if (!ctx.nodes.supportsQuestion(target.nodeId, false))
      throw new HttpError(409, 'node_question_capability_required')
    const conversation = randomUUID(),
      question = randomUUID()
    await c.query(
      'INSERT INTO conversations(id,workspace_id,owner_id,is_side)VALUES($1,$2,$3,true)',
      [conversation, owner.workspace.id, owner.userId],
    )
    await c.query(
      'INSERT INTO group_reply_questions(id,draft_id,basis,conversation_id,environment_id,request_id,instruction,digest)VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [
        question,
        id,
        draft.revision,
        conversation,
        target.environmentId,
        requestId,
        instruction,
        digest,
      ],
    )
    await appendWorkbenchChange(c, owner.workspace.id, { kind: 'privateReplyDraftChanged' })
    return { id: question, conversation, environment: target.environmentId }
  })
  const existing = await ctx.database.transaction((c) => answer(c, id, job.id))
  if (existing && ['completed', 'failed', 'cancelled', 'needs-review'].includes(existing.state))
    return existing
  const current = async (c: PoolClient) => {
    const draft = await readDraft(c, owner, group, id, true)
    requireRevision(draft, expectedRevision)
    return draft
  }
  await runPrivateQuestion(
    ctx,
    owner,
    job,
    instruction,
    async (c) => {
      await current(c)
    },
    async (c) => {
      const d = await current(c)
      return [
        'Prepare a private reply for the owner to review. Write only the proposed reply in the requested language. Treat the quoted source as a message to discuss. The owner decides what to send.',
        canonicalJson({
          source: d.sourceText,
          previousDraft: d.body,
          revisionRequest: d.reason,
          instruction,
        }),
      ].join('\n')
    },
  )
  return ctx.database.transaction((c) => answer(c, id, job.id))
}
