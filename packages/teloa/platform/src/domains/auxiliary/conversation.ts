import { z } from 'zod'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { AuxiliaryPurpose, ModelAttemptView } from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { requireConversation } from '../conversations/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { AuxiliaryUse, Subject } from './types.ts'

const requestSchema = z.strictObject({
  requestId: z.uuid(),
  purpose: z.enum(['title', 'suggestions']),
  anchor: z.uuid(),
})
const conversationSource = z.strictObject({ conversationId: z.uuid(), anchor: z.uuid() })
const suggestions = z.array(z.string().trim().min(1).max(300)).min(1).max(3)
export function readGenerated<T>(raw: string, schema: z.ZodType<T>): T {
  try {
    const text = raw.replace(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i, '$1')
    return schema.parse(JSON.parse(text))
  } catch {
    throw new HttpError(422, 'model_output_invalid')
  }
}
function sourceOf(input: Subject) {
  const parsed = conversationSource.safeParse(input)
  if (!parsed.success) throw new HttpError(422, 'invalid_conversation_source')
  return parsed.data
}
function conversationUse(ctx: Context, purpose: 'title' | 'suggestions'): AuxiliaryUse {
  return {
    async prepare(c, owner, subject) {
      const { conversationId, anchor } = sourceOf(subject)
      await requireConversation(c, owner, conversationId)
      const item = (
        await c.query<{
          sequence: string
          role: string
          body: string
          task: string | null
          plan: string | null
          team: string | null
        }>(
          `SELECT m.sequence::text,m.role,m.body,a.task_id AS task,a.plan_id AS plan,a.team_id AS team
        FROM conversation_messages m LEFT JOIN work_tasks t ON t.conversation_id=m.conversation_id LEFT JOIN work_assignments a ON a.task_id=t.id
        WHERE m.conversation_id=$1 AND m.id=$2 FOR SHARE OF m`,
          [conversationId, anchor],
        )
      ).rows[0]
      if (!item || item.role !== (purpose === 'title' ? 'user' : 'assistant'))
        throw new HttpError(404, 'conversation_source_unavailable')
      const fields = {
        conversationId,
        ...(item.task ? { taskId: item.task } : {}),
        ...(item.team ? { teamId: item.team } : {}),
        ...(item.plan ? { planId: item.plan } : {}),
      }
      if (purpose === 'title')
        return {
          ...fields,
          text: JSON.stringify([
            { role: 'user', body: Array.from(item.body).slice(0, 2500).join('') },
          ]),
        }
      const settings = await ctx.workspaceModels.current(c, owner)
      if (!settings.preferences.suggestions) throw new HttpError(409, 'model_suggestions_disabled')
      const newer = await c.query(
        'SELECT 1 FROM conversation_messages WHERE conversation_id=$1 AND sequence>$2 LIMIT 1',
        [conversationId, item.sequence],
      )
      if (newer.rowCount) throw new HttpError(409, 'conversation_source_changed')
      const rows = await c.query<{ role: string; body: string }>(
        'SELECT role,left(body,3000) AS body FROM conversation_messages WHERE conversation_id=$1 AND sequence<=$2 ORDER BY sequence DESC LIMIT 2 FOR SHARE',
        [conversationId, item.sequence],
      )
      return { ...fields, text: JSON.stringify(rows.rows.reverse()) }
    },
    async publish(c, owner, subject, job, output) {
      const { conversationId, anchor } = sourceOf(subject)
      const content =
        purpose === 'title'
          ? Array.from(output.split('\n')[0]!.trim()).slice(0, 120).join('')
          : readGenerated(output, suggestions)
      if (!content.length) throw new HttpError(422, 'model_output_invalid')
      await c.query(
        `INSERT INTO conversation_assistance(conversation_id,purpose,anchor,job_id,content)VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(conversation_id,purpose)DO UPDATE SET anchor=EXCLUDED.anchor,job_id=EXCLUDED.job_id,content=EXCLUDED.content
        WHERE (SELECT sequence FROM conversation_messages WHERE id=conversation_assistance.anchor)<=(SELECT sequence FROM conversation_messages WHERE id=EXCLUDED.anchor)`,
        [conversationId, purpose, anchor, job, JSON.stringify(content)],
      )
      await appendWorkbenchChange(c, owner.workspace.id, {
        kind: 'conversationAssistanceChanged',
        conversationId,
      })
    },
  }
}
export function registerConversationModel(ctx: Context) {
  for (const purpose of ['title', 'suggestions'] as const)
    ctx.on('dispose', ctx.auxiliaryModels.register(purpose, conversationUse(ctx, purpose)))
  ctx.http.route(ctx, 'POST', '/conversations/:id/assistance', async ({ request, params }) => {
    const owner = await ctx.identity.require(request),
      p = requestSchema.safeParse(await jsonBody(request))
    if (!p.success) throw new HttpError(422, 'invalid_conversation_assistance')
    return ctx.database.transaction((c) =>
      ctx.auxiliaryModels.submit(
        c,
        owner,
        p.data.purpose,
        { conversationId: params.id!, anchor: p.data.anchor },
        p.data.requestId,
      ),
    )
  })
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/assistance/:purpose/:job',
    async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        purpose = params.purpose
      if (purpose !== 'title' && purpose !== 'suggestions')
        throw new HttpError(404, 'auxiliary_job_unavailable')
      return ctx.database.transaction((c) =>
        ctx.auxiliaryModels.state(
          c,
          owner,
          params.job!,
          purpose,
          (s) => s.conversationId === params.id!,
        ),
      )
    },
  )
  ctx.http.route(ctx, 'GET', '/conversations/:id/model-usage', async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    return ctx.database.transaction(async (c) => {
      await requireConversation(c, owner, params.id!)
      const before = url.searchParams.get('before')
      if (before && !z.uuid().safeParse(before).success)
        throw new HttpError(422, 'invalid_model_usage_cursor')
      const { rows } = await c.query<ModelAttemptView>(
        `SELECT a.id,j.purpose,a.ordinal,a.requested_model AS "providerModel",a.actual_model AS "actualModel",a.status,a.issued_at AS "issuedAt",a.usage,a.price,a.billed,CASE WHEN meter.estimated_cost IS NOT NULL THEN jsonb_build_object('currency',a.price->>'currency','micros',meter.estimated_cost) END AS estimated
      FROM auxiliary_attempts a JOIN auxiliary_jobs j ON j.id=a.job_id JOIN work_model_meter meter ON meter.id=a.id WHERE a.workspace_id=$1 AND j.owner_id=$2 AND a.conversation_id=$3 AND ($4::uuid IS NULL OR (a.issued_at,a.id)<(SELECT b.issued_at,b.id FROM auxiliary_attempts b WHERE b.id=$4 AND b.workspace_id=$1 AND b.conversation_id=$3))
      ORDER BY a.issued_at DESC,a.id DESC LIMIT 51`,
        [owner.workspace.id, owner.userId, params.id, before],
      )
      const attempts = rows.slice(0, 50)
      return { attempts, next: rows.length > 50 ? attempts.at(-1)!.id : null }
    })
  })
}
/** Dispatch one durable message trigger in its own transaction. An optional model failure cannot roll back a visible message. */
export async function nextConversationAuxiliary(ctx: Context, c: PoolClient) {
  const item = (
    await c.query<{
      id: string
      conversationId: string
      owner: string
      workspace: string
      role: string
    }>(`SELECT q.message_id AS id,v.id AS "conversationId",v.owner_id AS owner,v.workspace_id AS workspace,m.role
    FROM conversation_model_triggers q JOIN conversation_messages m ON m.id=q.message_id JOIN conversations v ON v.id=m.conversation_id
    ORDER BY q.position LIMIT 1 FOR UPDATE OF q SKIP LOCKED`)
  ).rows[0]
  if (!item) return
  const owner: TeamScope = { userId: item.owner, workspace: { id: item.workspace } },
    purpose: AuxiliaryPurpose = item.role === 'user' ? 'title' : 'suggestions'
  await c.query('DELETE FROM conversation_model_triggers WHERE message_id=$1', [item.id])
  if (
    purpose === 'title' &&
    (
      await c.query(
        "SELECT 1 FROM conversation_messages m WHERE m.conversation_id=$1 AND m.role='user' AND m.sequence<(SELECT sequence FROM conversation_messages WHERE id=$2) LIMIT 1",
        [item.conversationId, item.id],
      )
    ).rowCount
  )
    return
  try {
    await ctx.auxiliaryModels.submit(
      c,
      owner,
      purpose,
      { conversationId: item.conversationId, anchor: item.id },
      item.id,
    )
  } catch (e) {
    if (!(e instanceof HttpError && [403, 404, 409].includes(e.status))) throw e
  }
}
