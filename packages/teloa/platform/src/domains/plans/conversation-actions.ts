import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  changeDialoguePlan,
  type ChangeDialoguePlan,
  type DialoguePlanReceipt,
  type DialoguePlanReview,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { requireConversation, requireWritableConversation } from '../conversations/index.ts'
import { selection } from '../environments/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

type Source = { conversationId: string; messageId: string; planId: string }

async function sourcePlan(c: PoolClient, owner: TeamScope, source: Source, writing = false) {
  await requireConversation(c, owner, source.conversationId)
  const stored = (
    await c.query<{
      id: string
      teamId: string
      teamName: string
      teamArchived: boolean
      title: string
      versionId: string
      archiveRevision: number
      archived: boolean
      enabled: boolean
      trigger: DialoguePlanReview['trigger']
      expression: string | null
      timezone: string | null
      cadenceRevision: number
      assigneeRevision: number
    }>(
      `SELECT r.id,t.id AS "teamId",t.name AS "teamName",t.archived_at IS NOT NULL AS "teamArchived",
          v.definition->>'title' AS title,r.version_id AS "versionId",r.enabled,
          r.plan_archive_revision AS "archiveRevision",r.plan_archived_at IS NOT NULL AS archived,
          v.definition#>>'{definition,trigger}' AS trigger,
          COALESCE(sc.expression,v.definition#>>'{definition,schedule}') AS expression,
          sc.timezone,COALESCE(sc.revision,0) AS "cadenceRevision",
          COALESCE(a.revision,0) AS "assigneeRevision"
        FROM conversation_messages m JOIN conversation_plan_sources o ON o.message_id=m.id
        JOIN team_resources r ON r.id=o.plan_id AND r.kind='plan'
        JOIN visible_teams t ON t.id=r.team_id AND t.workspace_id=$4 AND NOT t.is_example
        JOIN team_versions v ON v.id=r.version_id
        LEFT JOIN work_plan_schedules sc ON sc.plan_id=r.id
        LEFT JOIN team_plan_assignees a ON a.plan_id=r.id
        WHERE m.conversation_id=$1 AND m.id::text=$2 AND r.id::text=$3` +
        (writing ? ' FOR UPDATE OF r FOR SHARE OF t' : ''),
      [source.conversationId, source.messageId, source.planId, owner.workspace.id],
    )
  ).rows[0]
  if (!stored) throw new HttpError(404, 'conversation_plan_not_found')
  return stored
}

async function reviewPlan(c: PoolClient, owner: TeamScope, source: Source, writing = false) {
  await requireWritableConversation(c, source.conversationId)
  const place = await selection(c, owner, source.conversationId)
  const stored = await sourcePlan(c, owner, source, writing)
  if (stored.archived || stored.teamArchived) throw new HttpError(409, 'plan_archived')
  if (place.teamId !== stored.teamId) throw new HttpError(409, 'context_revision_changed')
  const review: DialoguePlanReview = {
    ...source,
    stateDigest: sha256(canonicalJson([source, place.revision, stored])),
    teamId: stored.teamId,
    teamName: stored.teamName,
    title: stored.title,
    enabled: stored.enabled,
    trigger: stored.trigger,
    expression: stored.expression,
    timezone: stored.timezone,
  }
  return { review, assigneeRevision: stored.assigneeRevision }
}

function adjustedSchedule(
  review: DialoguePlanReview,
  input: Extract<ChangeDialoguePlan, { action: 'schedule' }>,
) {
  if (review.trigger !== 'schedule' || !review.expression)
    throw new HttpError(409, 'plan_has_no_schedule')
  if (!input.time && input.repeat === 'unchanged') return review.expression
  if (!input.time) throw new HttpError(422, 'invalid_schedule_time')
  const [hour, minute] = input.time.split(':').map(Number)
  const clock = minute + ' ' + hour + ' '
  if (input.repeat === 'daily') return clock + '* * *'
  if (typeof input.repeat === 'number') return clock + '* * ' + input.repeat
  const before = review.expression.trim().split(/\s+/)
  if (
    ![5, 6].includes(before.length) ||
    !/^\d{1,2}$/.test(before[0]!) ||
    !/^\d{1,2}$/.test(before[1]!)
  )
    throw new HttpError(422, 'invalid_schedule_expression')
  return clock + before.slice(2).join(' ')
}

async function findReceipt(c: PoolClient, owner: TeamScope, request: string) {
  return (
    await c.query<{ digest: string; receipt: DialoguePlanReceipt }>(
      'SELECT digest,receipt FROM conversation_plan_actions WHERE workspace_id=$1 AND request_id::text=$2',
      [owner.workspace.id, request],
    )
  ).rows[0]
}

async function change(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  source: Source,
  input: ChangeDialoguePlan,
) {
  await requireConversation(c, owner, source.conversationId)
  const { requestId, ...fields } = input
  const digest = sha256(canonicalJson([source, fields]))
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    owner.workspace.id + ':conversation-plan-action:' + requestId,
  ])
  const saved = await findReceipt(c, owner, requestId)
  if (saved) {
    if (digest !== saved.digest) throw new HttpError(409, 'request_conflict')
    return saved.receipt
  }
  const { review, assigneeRevision } = await reviewPlan(c, owner, source, true)
  if (input.stateDigest !== review.stateDigest) throw new HttpError(409, 'plan_action_changed')
  if (
    (input.action === 'pause' && !review.enabled) ||
    (input.action === 'enable' && review.enabled)
  )
    throw new HttpError(409, 'plan_action_changed')
  const expression =
    input.action === 'schedule' ? adjustedSchedule(review, input) : review.expression
  const timezone = (input.action === 'pause' ? undefined : input.timezone) ?? review.timezone
  const enabled = input.action === 'schedule' ? review.enabled : input.action === 'enable'
  await ctx.teamAccess.setEnabledIn(
    c,
    owner,
    review.teamId,
    source.planId,
    { enabled, expectedAssigneeRevision: assigneeRevision, ...(timezone && { timezone }) },
    input.action === 'schedule' && expression ? expression : undefined,
  )
  const actual = await sourcePlan(c, owner, source)
  const receipt: DialoguePlanReceipt = {
    ...source,
    teamId: review.teamId,
    requestId,
    action: input.action,
    stateDigest: input.stateDigest,
    enabled: actual.enabled,
    schedule: actual.expression,
    timezone: actual.timezone,
  }
  await c.query(
    'INSERT INTO conversation_plan_actions(workspace_id,request_id,message_id,plan_id,digest,receipt) VALUES($1,$2,$3,$4,$5,$6)',
    [owner.workspace.id, requestId, source.messageId, source.planId, digest, receipt],
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  return receipt
}

export function mountDialoguePlanActions(ctx: Context) {
  const path = '/conversations/:id/messages/:message/plans/:plan'
  const source = (p: Record<string, string>) => ({
    conversationId: p.id!,
    messageId: p.message!,
    planId: p.plan!,
  })
  ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    return ctx.database.transaction(async (c) => {
      await requireConversation(c, owner, params.id!)
      return (await reviewPlan(c, owner, source(params))).review
    })
  })
  ctx.http.route(ctx, 'POST', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const input = changeDialoguePlan.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_plan_action')
    return ctx.database.transaction((c) => change(ctx, c, owner, source(params), input.data))
  })
  ctx.http.route(ctx, 'GET', path + '/requests/:requestId', async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const from = source(params)
    return ctx.database.transaction(async (c) => {
      await sourcePlan(c, owner, from)
      const saved = await findReceipt(c, owner, params.requestId!)
      if (
        !saved ||
        saved.receipt.conversationId !== from.conversationId ||
        saved.receipt.messageId !== from.messageId ||
        saved.receipt.planId !== from.planId
      )
        throw new HttpError(404, 'plan_action_receipt_not_found')
      return saved.receipt
    })
  })
}
