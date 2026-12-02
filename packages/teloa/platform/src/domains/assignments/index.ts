import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { assignTeamTask, type TeamTaskReceipt } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import type {
  DirectWorkBrief,
  ApplicationConnectionChoice,
  AssignmentBudget,
  AssignmentSummary,
  BusinessFact,
  ReviewMethod,
} from '@teloa/protocol'
import { pinAssignmentConnections } from '../team-access/index.ts'
import { pinTemplateMaterials } from '../materials/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import {
  requireFormalTeam,
  requireTeam,
  requireEmployeeIntake,
  requireTeamIntake,
  defaultTeamEnvironment,
  type TeamScope,
} from '../teams/index.ts'
import type { Database } from '../storage/index.ts'
import { queueTurn } from '../work-queue/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

import { recordWorkRound } from '../work-rounds/index.ts'
export { conversationAssignmentsPlugin } from './from-conversation.ts'
export { taskEnvironmentCopiesPlugin } from './environment-copy.ts'

type PrivateWorkplace = { environmentId: string; directory: string }
type AssignmentTarget = { title: string; reviewer: ReviewMethod } & (
  { employeeId: string; assistant?: never } | { employeeId: null; assistant: PrivateWorkplace }
)
type RouteIds<Id extends string | null> = { planId: Id; templateId: Id; templateVersionId: Id }
export type AssignmentRoute = AssignmentTarget & RouteIds<string> & { employeeId: string }
export async function closeAssignmentAttention(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  taskId: string,
) {
  await ctx.handoffDelegation.cancel(client, owner, taskId)
  await client.query(
    `UPDATE attention_entries SET resolved_at=clock_timestamp() WHERE workspace_id=$1 AND
    (source_id IN(SELECT id FROM work_report_versions WHERE task_id=$2) OR source_id IN(SELECT id FROM work_turns WHERE task_id=$2)) AND resolved_at IS NULL`,
    [owner.workspace.id, taskId],
  )
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
}
const select = `SELECT a.task_id AS "taskId",a.team_id AS "teamId",t.conversation_id AS "conversationId",t.title,t.state,a.owner_handles AS "ownerHandles",
 a.plan_id AS "planId",a.template_id AS "templateId",a.template_version_id AS "templateVersionId",a.employee_id AS "employeeId",
 a.record_id AS "recordId",a.first_fact AS "factId",f.version_id AS "recordVersionId",a.round,a.parent_task AS "parentTaskId",a.previous_task AS "previousTaskId",a.reviewer,t.created_at AS "createdAt",
 CASE WHEN o.id IS NOT NULL THEN jsonb_build_object('id',o.id,'scheduledAt',o.scheduled_at,'timezone',o.timezone,'localTime',o.local_slot,'missedCount',o.missed_count) END AS occurrence,
 CASE WHEN b.id IS NOT NULL THEN jsonb_build_object('id',b.id,'kind',b.kind,'projectId',b.project_id,'goal',b.goal,'criteria',b.criteria) END AS brief
 FROM work_assignments a JOIN work_tasks t ON t.id=a.task_id LEFT JOIN business_source_facts f ON f.id=a.first_fact LEFT JOIN work_plan_occurrences o ON o.id=a.occurrence_id LEFT JOIN work_briefs b ON b.id=a.brief_id`
export class Assignments {
  private readonly db: Database
  constructor(db: Database) {
    this.db = db
  }
  async get(client: PoolClient, owner: TeamScope, team: string, id: string) {
    await requireTeam(client, owner, team)
    const row = (
      await client.query<AssignmentSummary>(select + ' WHERE a.team_id=$1 AND a.task_id::text=$2', [
        team,
        id,
      ])
    ).rows[0]
    if (!row) throw new HttpError(404, 'assignment_not_found')
    return row
  }
  async list(owner: TeamScope, team: string, recordId: string | null, before: string | null) {
    return this.db.transaction(async (client) => {
      await requireTeam(client, owner, team)
      const result = await client.query<AssignmentSummary>(
        select +
          ` WHERE a.team_id=$1 AND ($2::text IS NULL OR a.record_id::text=$2)
        AND ($3::text IS NULL OR (t.created_at,t.id)<(SELECT t0.created_at,t0.id FROM work_tasks t0 WHERE t0.team_id=$1 AND t0.id::text=$3))
        ORDER BY t.created_at DESC,t.id DESC LIMIT 51`,
        [team, recordId, before],
      )
      const rows = result.rows.slice(0, 50)
      return { tasks: rows, next: result.rows.length > 50 ? rows.at(-1)!.taskId : null }
    })
  }
  async latest(client: PoolClient, planId: string, recordId: string) {
    return (
      await client.query<AssignmentSummary>(
        select +
          ' WHERE a.plan_id=$1 AND a.record_id=$2 AND a.parent_task IS NULL ORDER BY a.round DESC LIMIT 1 FOR NO KEY UPDATE OF t',
        [planId, recordId],
      )
    ).rows[0]
  }
  async forFact(client: PoolClient, planId: string, factId: string) {
    return (
      await client.query<AssignmentSummary>(
        select +
          ' JOIN work_assignment_facts af ON af.task_id=a.task_id WHERE a.plan_id=$1 AND af.fact_id=$2 AND a.parent_task IS NULL ORDER BY a.round DESC LIMIT 1',
        [planId, factId],
      )
    ).rows[0]
  }
  async attach(
    client: PoolClient,
    task: AssignmentSummary,
    fact: BusinessFact,
    ownerFirst: boolean,
  ): Promise<AssignmentSummary> {
    await client.query(
      'INSERT INTO work_assignment_facts(task_id,fact_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
      [task.taskId, fact.id],
    )
    if (ownerFirst && task.factId === fact.id && !['completed', 'cancelled'].includes(task.state)) {
      const updated = await client.query(
        `UPDATE work_assignments SET reviewer='{"kind":"owner"}',owner_assigned=true WHERE task_id=$1 AND NOT owner_assigned`,
        [task.taskId],
      )
      if (updated.rowCount) return { ...task, reviewer: { kind: 'owner' } as const }
    }
    return task
  }
  async direct(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    assignee: string | PrivateWorkplace,
    title: string,
    brief: Omit<DirectWorkBrief, 'id'>,
    budget?: AssignmentBudget,
    reviewer: ReviewMethod = { kind: 'owner' },
    prior?: AssignmentSummary,
    applicationConnections?: readonly ApplicationConnectionChoice[],
  ) {
    const id = randomUUID()
    await client.query(
      'INSERT INTO work_briefs(id,team_id,kind,project_id,goal,criteria)VALUES($1,$2,$3,$4,$5,$6)',
      [id, teamId, brief.kind, brief.projectId, brief.goal, brief.criteria],
    )
    return this.create(
      client,
      owner,
      { teamId, briefId: id },
      {
        planId: null,
        templateId: null,
        templateVersionId: null,
        ...(typeof assignee === 'string'
          ? { employeeId: assignee }
          : { employeeId: null, assistant: assignee }),
        title,
        reviewer,
      },
      prior,
      reviewer.kind === 'owner',
      budget,
      undefined,
      applicationConnections,
    )
  }
  async create(
    client: PoolClient,
    owner: TeamScope,
    origin:
      BusinessFact | { teamId: string; occurrenceId: string } | { teamId: string; briefId: string },
    route: AssignmentTarget & (RouteIds<string> | RouteIds<null>),
    prior: AssignmentSummary | undefined,
    manual: boolean,
    budget?: AssignmentBudget,
    parent?: AssignmentSummary,
    applicationConnections: readonly ApplicationConnectionChoice[] = [],
  ) {
    // Follow-up evidence belongs to the work the team already accepted.
    if (!parent) await requireTeamIntake(client, origin.teamId)
    const reviewer = manual ? ({ kind: 'owner' } as const) : route.reviewer
    await requireEmployeeIntake(
      client,
      owner,
      origin.teamId,
      route.employeeId,
      reviewer.kind === 'employee' ? reviewer.employeeId : undefined,
    )
    const teamEnvironment = route.employeeId
      ? await defaultTeamEnvironment(client, origin.teamId)
      : null
    const teamDirectory = teamEnvironment
      ? ((
          await client.query<{ directory: string | null }>(
            "SELECT profile->>'directory' AS directory FROM node_bindings WHERE environment_id=$1 AND revoked_at IS NULL",
            [teamEnvironment],
          )
        ).rows[0]?.directory ?? null)
      : null
    const id = randomUUID(),
      conversation = randomUUID()
    await client.query('INSERT INTO conversations(id,owner_id,workspace_id) VALUES($1,$2,$3)', [
      conversation,
      owner.userId,
      owner.workspace.id,
    ])
    await client.query(
      "INSERT INTO work_tasks(id,team_id,conversation_id,title,state)VALUES($1,$2,$3,$4,'pending')",
      [id, origin.teamId, conversation, route.title],
    )
    await client.query(
      `INSERT INTO work_assignments(task_id,team_id,plan_id,template_id,template_version_id,employee_id,record_id,first_fact,round,previous_task,reviewer,owner_assigned,parent_task,occurrence_id,brief_id,assistant_environment,assistant_directory,employee_environment,employee_directory)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [
        id,
        origin.teamId,
        route.planId,
        route.templateId,
        route.templateVersionId,
        route.employeeId,
        'recordId' in origin ? origin.recordId : null,
        'id' in origin ? origin.id : null,
        parent?.round ?? (prior?.round ?? 0) + 1,
        prior?.taskId ?? null,
        reviewer,
        manual,
        parent?.taskId ?? null,
        'occurrenceId' in origin ? origin.occurrenceId : null,
        'briefId' in origin ? origin.briefId : null,
        route.assistant?.environmentId ?? null,
        route.assistant?.directory ?? null,
        teamEnvironment,
        teamDirectory,
      ],
    )
    const task = await this.get(client, owner, origin.teamId, id)
    if (route.employeeId && (task.brief?.projectId || applicationConnections.length))
      await pinAssignmentConnections(client, owner, {
        task: id,
        team: origin.teamId,
        employee: route.employeeId,
        project: task.brief?.projectId ?? null,
        chosen: applicationConnections,
      })
    await pinTemplateMaterials(client, task)
    await queueTurn(client, {
      workspace: owner.workspace.id,
      team: origin.teamId,
      task: id,
      employee: route.employeeId,
      purpose: 'submit',
      version: 0,
      origin: parent ? 'follow-up' : 'initial',
      ...(budget ? { budget } : {}),
    })
    if ('recordId' in origin) {
      await this.attach(client, task, origin, false)
      if (!parent) await recordWorkRound(client, task.taskId)
    }
    await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
    return task
  }
}
declare module 'cordis' {
  interface Context {
    assignments: Assignments
  }
}
export const assignmentsPlugin = {
  inject: ['database', 'http', 'identity', 'teamAccess'],
  apply(ctx: Context) {
    const store = new Assignments(ctx.database)
    ctx.set('assignments', store)
    const path = '/api/teams/:team/assignments'
    ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) =>
      store.list(
        await ctx.identity.require(request),
        params.team!,
        url.searchParams.get('record'),
        url.searchParams.get('before'),
      ),
    )
    ctx.http.route(ctx, 'GET', path + '/:task', async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) => store.get(c, owner, params.team!, params.task!))
    })
    const manual = path + '/manual'
    ctx.http.route(
      ctx,
      'GET',
      manual + '/receipts/:requestId',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.requireOwnerView(request, url)
        const key = assignTeamTask.shape.requestId.safeParse(params.requestId)
        if (!key.success) throw new HttpError(400, 'invalid_assignment_request')
        const requestId = key.data.toLowerCase()
        return ctx.database.transaction(async (c): Promise<TeamTaskReceipt> => {
          const team = await requireFormalTeam(c, owner, params.team!)
          await c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))', [
            'team-manual:' + team.id + ':' + requestId,
          ])
          const { rows } = await c.query<{ task_id: string }>(
            'SELECT task_id FROM work_manual_requests WHERE team_id=$1 AND request_id=$2',
            [team.id, requestId],
          )
          if (!rows[0]) throw new HttpError(404, 'assignment_receipt_not_found')
          return { requestId, taskId: rows[0].task_id, teamId: team.id, projectId: null }
        })
      },
    )
    ctx.http.route(ctx, 'POST', manual, async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      const parsed = assignTeamTask.safeParse(await jsonBody(request))
      if (!parsed.success) throw new HttpError(422, 'invalid_assignment_request')
      const { requestId: submitted, ...work } = parsed.data
      const requestId = submitted.toLowerCase(),
        digest = sha256(canonicalJson(work))
      return ctx.database.transaction(async (c): Promise<TeamTaskReceipt> => {
        const { id: team } = await requireFormalTeam(c, owner, params.team!)
        await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          'team-manual:' + team + ':' + requestId,
        ])
        const prior = (
          await c.query<{ task_id: string; digest: string }>(
            'SELECT task_id,digest FROM work_manual_requests WHERE team_id=$1 AND request_id=$2',
            [team, requestId],
          )
        ).rows[0]
        if (prior) {
          if (prior.digest !== digest) throw new HttpError(409, 'request_conflict')
          return { requestId, taskId: prior.task_id, teamId: team, projectId: null }
        }
        await requireTeamIntake(c, team)
        if ((await requireFormalTeam(c, owner, team)).lifecycleRevision !== work.expectedRevision)
          throw new HttpError(409, 'team_changed')
        await ctx.teamAccess.employeeAccounts(c, owner, team, work.employeeId)
        const task = await store.direct(
          c,
          owner,
          team,
          work.employeeId,
          work.title,
          {
            kind: 'manual',
            projectId: null,
            goal: work.goal,
            criteria: work.criteria,
          },
          work.budget,
        )
        await c.query(
          'INSERT INTO work_manual_requests(team_id,request_id,digest,task_id) VALUES($1,$2,$3,$4)',
          [team, requestId, digest, task.taskId],
        )
        return { requestId, taskId: task.taskId, teamId: team, projectId: null }
      })
    })
  },
}
