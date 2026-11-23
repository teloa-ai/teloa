import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { teamPackage, type AskResourceDraft, type ResourceDraftAnswer } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { primaryAssistantEnvironment } from '../environments/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { draft, draftCursor, requireDraftRevision } from './store.ts'

const format = JSON.stringify(
  z.toJSONSchema(teamPackage, { io: 'input', reused: 'ref', unrepresentable: 'any' }),
)
type Question = { id: string; conversation: string; environment: string; signature: string }
const questionFields = 'id,conversation_id AS conversation,environment_id AS environment,signature'
export async function askDraft(
  ctx: Context,
  owner: TeamScope,
  id: string,
  input: AskResourceDraft,
) {
  const q = await ctx.database.transaction(async (c) => {
    const row = await draft(c, owner, id, true),
      signature = sha256(canonicalJson(input))
    const prior = (
      await c.query<Question>(
        `SELECT ${questionFields} FROM team_draft_questions WHERE draft_id=$1 AND request_id=$2`,
        [id, input.requestId],
      )
    ).rows[0]
    if (prior) {
      if (prior.signature !== signature) throw new HttpError(409, 'resource_draft_request_changed')
      return prior
    }
    requireDraftRevision(row, input.expectedRevision)
    const env = await primaryAssistantEnvironment(c, owner),
      target = await ctx.nodes.registry.assistantTarget(c, owner, env)
    if (!ctx.nodes.online(target.nodeId)) throw new HttpError(503, 'node_offline')
    if (!ctx.nodes.supportsQuestion(target.nodeId, false))
      throw new HttpError(409, 'node_question_capability_required')
    const conversation = randomUUID(),
      question = randomUUID()
    await c.query(
      'INSERT INTO conversations(id,workspace_id,owner_id,is_side) VALUES($1,$2,$3,true)',
      [conversation, owner.workspace.id, owner.userId],
    )
    await c.query(
      `INSERT INTO team_draft_questions(id,draft_id,basis,conversation_id,environment_id,request_id,instruction,signature)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        question,
        id,
        row.revision,
        conversation,
        target.environmentId,
        input.requestId,
        input.instruction,
        signature,
      ],
    )
    return { id: question, conversation, environment: target.environmentId, signature }
  })
  const existing = await ctx.database.transaction((c) => readAnswer(c, owner, id, q.id))
  if (
    existing.executionId &&
    ['completed', 'failed', 'cancelled', 'needs-review'].includes(existing.state)
  )
    return existing
  const verify = async (c: PoolClient) => {
    const row = await draft(c, owner, id, true)
    requireDraftRevision(row, input.expectedRevision)
    return row
  }
  const run = await ctx.executions.start(
    owner,
    q.conversation,
    q.id,
    input.instruction,
    q.environment,
    null,
    async (c, model) => {
      const node = await ctx.nodes.registry.assistantTarget(c, owner, q.environment)
      if (!ctx.nodes.online(node.nodeId)) throw new HttpError(503, 'node_offline')
      if (!ctx.nodes.supportsQuestion(node.nodeId, !!model))
        throw new HttpError(409, 'node_question_capability_required')
      return { target: node, place: undefined }
    },
    (n) => ctx.nodes.supportsModelAttempts(n),
    {
      kind: 'question',
      authorize: async (c) => {
        await verify(c)
      },
      model: async (c) => {
        const model = await ctx.workspaceModels.primary(c, owner)
        if (model && !model.available) throw new HttpError(409, 'execution_model_unavailable')
        return model?.id ?? null
      },
      prompt: async (c) => {
        const row = await verify(c)
        return [
          'Prepare a draft Teloa team package for the owner. Return one JSON object matching the schema below. Use the language of the request for user-facing names and descriptions.',
          'You have no tools. Prepare only portable definitions, never include credentials, account bindings, grants, runtime identifiers or personal records. Keep stable identifiers for unchanged definitions. Reference dependencies by their exact version and alias. If something essential is unclear, ask the owner for clarification.',
          format,
          canonicalJson({
            title: row.title,
            existingDraft: row.document,
            instruction: input.instruction,
          }),
        ].join('\n')
      },
    },
  )
  await ctx.nodes.dispatch(run.nodeId, run.executionId)
  return ctx.database.transaction((c) => readAnswer(c, owner, id, q.id))
}
export async function readAnswer(c: PoolClient, owner: TeamScope, id: string, question: string) {
  const result = (
    await c.query<ResourceDraftAnswer>(
      `SELECT q.id,q.request_id AS "requestId",q.basis AS revision,q.instruction,coalesce(e.state,'not-started') AS state,e.id AS "executionId",m.body
    FROM team_draft_questions q JOIN team_resource_drafts d ON d.id=q.draft_id
    LEFT JOIN executions e ON e.conversation_id=q.conversation_id AND e.request_id=q.id
    LEFT JOIN conversation_messages m ON e.state='completed' AND m.id=e.reply_id AND m.execution_id=e.id AND m.role='assistant'
    WHERE d.id::text=$1 AND q.id::text=$2 AND d.owner_id=$3 AND d.workspace_id=$4`,
      [id, question, owner.userId, owner.workspace.id],
    )
  ).rows[0]
  if (!result) throw new HttpError(404, 'draft_answer_missing')
  return result
}
export async function questionList(
  c: PoolClient,
  owner: TeamScope,
  id: string,
  before: string | null,
) {
  await draft(c, owner, id)
  const { rows } = await c.query(
    `SELECT q.id,q.basis AS revision,q.instruction,q.position::text AS position,q.request_id AS "requestId",coalesce(e.state,'not-started') AS state
    FROM team_draft_questions q LEFT JOIN executions e ON e.request_id=q.id AND e.conversation_id=q.conversation_id
    WHERE q.draft_id=$1 AND ($2::bigint IS NULL OR q.position<$2) ORDER BY q.position DESC LIMIT 51`,
    [id, draftCursor(before)],
  )
  return { items: rows.slice(0, 50), next: rows.length > 50 ? rows[49]!.position : null }
}
