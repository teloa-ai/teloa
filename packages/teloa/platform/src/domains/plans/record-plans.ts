import { backgroundPaused } from '../background-control/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  reviewMethod,
  versionKey,
  type AssignmentAction,
  type BusinessFact,
  type RecordAssignment,
  type ReviewMethod,
  type TeamResource,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { requireTeam, type TeamScope } from '../teams/index.ts'
import { recordTriggerHistory, type TriggerHistory } from '../records/index.ts'
import type { AssignmentRoute } from '../assignments/index.ts'

type Plan = Extract<TeamResource, { kind: 'plan' }>
type Route = AssignmentRoute & {
  definition: Plan['definition']
  activeEmployee: boolean
  enabled: boolean
}
type Decision = {
  outcome: 'skipped' | 'optional' | 'assigned'
  reason: string | null
  taskId: string | null
}
const optional = (reason: string): Decision => ({ outcome: 'optional', reason, taskId: null })
const skipped = (reason: string): Decision => ({ outcome: 'skipped', reason, taskId: null })

export class RecordPlans {
  private readonly ctx: Context
  constructor(ctx: Context) {
    this.ctx = ctx
  }
  private async route(client: PoolClient, fact: BusinessFact, planId: string): Promise<Route> {
    const planState = (
      await client.query<{ enabled: boolean; settings: { reviewer?: ReviewMethod } }>(
        "SELECT enabled,settings FROM team_resources WHERE id::text=$1 AND team_id=$2 AND kind='plan' FOR SHARE",
        [planId, fact.teamId],
      )
    ).rows[0]
    if (!planState) throw new HttpError(404, 'plan_not_found')
    const resources = await this.ctx.teamResources.adopted(client, fact.teamId),
      adopted = resources.find((r) => r.id === planId),
      plan = adopted?.resource
    if (!adopted || plan?.kind !== 'plan' || plan.definition.trigger !== 'record-changed')
      throw new HttpError(404, 'plan_fact_out_of_scope')
    const links = new Map(
      plan.dependencies.map((d) => [
        d.name,
        resources.find((r) => versionKey(r.resource) === versionKey(d.resource)),
      ]),
    )
    const template = links.get(plan.definition.template),
      employee = links.get(plan.definition.employee)
    if (
      !Array.from(links.values()).some(
        (row) => row?.id === fact.recordTypeId && row.versionId === fact.recordTypeVersionId,
      )
    )
      throw new HttpError(404, 'plan_fact_out_of_scope')
    if (
      template?.resource.kind !== 'task-template' ||
      employee?.resource.kind !== 'employee-template'
    )
      throw new HttpError(409, 'plan_dependency_missing')
    const person = (
      await client.query<{ id: string; status: string }>(
        'SELECT id,status FROM team_employees WHERE team_id=$1 AND resource_id=$2 FOR SHARE',
        [fact.teamId, employee.id],
      )
    ).rows[0]
    if (!person) throw new HttpError(409, 'plan_employee_missing')
    return {
      planId,
      templateId: template.id,
      templateVersionId: template.versionId,
      employeeId: person.id,
      activeEmployee: person.status === 'active',
      enabled: planState.enabled,
      title: template.resource.title,
      definition: plan.definition,
      reviewer: reviewMethod.parse(planState.settings.reviewer ?? { kind: 'owner' }),
    }
  }
  private async lockRecord(client: PoolClient, fact: BusinessFact) {
    await client.query(
      'SELECT id FROM business_record_index WHERE id=$1 AND team_id=$2 FOR UPDATE',
      [fact.recordId, fact.teamId],
    )
  }
  async actions(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    record: string,
    version: string,
    factId: string,
  ) {
    const fact = await this.ctx.businessRecords.fact(client, owner, team, factId)
    if (fact.recordId !== record || fact.recordVersionId !== version)
      throw new HttpError(404, 'record_version_missing')
    const resources = await this.ctx.teamResources.adopted(client, team)
    const recordType = resources.find(
      (row) => row.id === fact.recordTypeId && row.versionId === fact.recordTypeVersionId,
    )
    if (!recordType) throw new HttpError(404, 'record_version_missing')
    const memberships = await this.ctx.recordVisibility.assignees(
      client,
      owner,
      team,
      fact.recordTypeId,
      fact.sourceId,
    )
    const employees = new Map(memberships.map((e) => [e.resource_id, e]))
    const assets = new Map(resources.map((row) => [versionKey(row.resource), row]))
    const choices = new Map<string, AssignmentAction['assignees']>()
    for (const row of resources) {
      const plan = row.resource
      if (
        plan.kind !== 'plan' ||
        plan.definition.trigger !== 'record-changed' ||
        !plan.dependencies.some((d) => versionKey(d.resource) === versionKey(recordType.resource))
      )
        continue
      const employee = plan.dependencies.find((d) => d.name === plan.definition.employee)?.resource
      const template = plan.dependencies.find((d) => d.name === plan.definition.template)?.resource
      const actor = employee && employees.get(assets.get(versionKey(employee))?.id ?? '')
      if (!actor || !template) continue
      const key = versionKey(template),
        options = choices.get(key) ?? []
      options.push({
        planId: row.id,
        employeeId: actor.id,
        name: actor.name,
        available: actor.available,
      })
      choices.set(key, options)
    }
    const actions: AssignmentAction[] = []
    for (const row of resources) {
      const action = row.resource
      if (action.kind !== 'business-action' || !action.definition.template) continue
      const template = action.dependencies.find(
        (d) => d.name === action.definition.template,
      )?.resource
      const assignees = template && choices.get(versionKey(template))
      if (assignees?.length)
        actions.push({ id: row.id, versionId: row.versionId, title: action.title, assignees })
    }
    return { actions }
  }
  private async mayAssign(client: PoolClient, owner: TeamScope, route: Route, fact: BusinessFact) {
    if (!route.activeEmployee) throw new HttpError(409, 'assigned_employee_paused')
    await this.ctx.recordVisibility.require(
      client,
      owner,
      fact.teamId,
      route.employeeId,
      fact.recordTypeId,
      fact.sourceId,
    )
  }
  private async automaticGate(
    client: PoolClient,
    fact: BusinessFact,
    route: Route,
    h: TriggerHistory,
    workspace: string,
  ): Promise<Decision | undefined> {
    if (!h.currentMatches) return skipped('current_condition_false')
    if (h.ambiguous) return optional('source_order_unknown')
    if (!h.inCurrentPeriod) return skipped('superseded_source_change')
    const every = route.definition.onMatch === 'each-change'
    if (!every && !h.isEntry) return skipped('condition_unchanged')
    const occurred = every && fact.occurredAt ? new Date(fact.occurredAt) : every ? null : h.entryAt
    const observed = every ? new Date(fact.observedAt) : h.entryObservedAt
    if (!occurred || !observed) return optional('source_time_unknown')
    if (occurred < h.sourceSince) return optional('before_source_activation')
    const periods = await client.query<{ opened: Date | null; active: boolean; expired: boolean }>(
      `SELECT min(opened_at) AS opened,
      COALESCE(bool_or(opened_at<=$2 AND (closed_at IS NULL OR closed_at>$2)),false) AS active,
      COALESCE($3::integer IS NOT NULL AND $2::timestamptz<clock_timestamp()-$3*interval '1 second',false) AS expired
      FROM team_resource_enabled_periods WHERE resource_id=$1`,
      [route.planId, occurred, route.definition.maxAgeSeconds ?? null],
    )
    const period = periods.rows[0]!
    if (!period.opened || observed < period.opened || occurred < period.opened)
      return optional('before_plan_activation')
    if (!period.active) return optional('plan_was_paused')
    const interrupted = await client.query(
      `SELECT 1 FROM background_pauses WHERE workspace_id=$1 AND
      (tstzrange(started_at,ended_at,'[)') @> $2::timestamptz OR tstzrange(started_at,ended_at,'[)') @> $3::timestamptz) LIMIT 1`,
      [workspace, observed, occurred],
    )
    if (interrupted.rowCount) return optional('workspace_was_paused')
    if (period.expired) return skipped('source_change_expired')
  }
  private async dispatch(
    client: PoolClient,
    owner: TeamScope,
    route: Route,
    fact: BusinessFact,
    action: 'automatic' | RecordAssignment['action'],
    budget?: RecordAssignment['budget'],
  ): Promise<Decision> {
    await this.lockRecord(client, fact)
    const store = this.ctx.assignments
    const prior = await store.latest(client, route.planId, fact.recordId)
    const policy = route.definition.rounds
    const history = await recordTriggerHistory(
      client,
      fact,
      route.definition.filters,
      policy?.kind === 'record' ? policy.reopenAfter : undefined,
      prior?.factId ?? null,
    )
    if (action === 'automatic') {
      const gate = await this.automaticGate(client, fact, route, history, owner.workspace.id)
      if (gate) return gate
    }
    if (action === 'backfill') {
      if (!route.enabled) throw new HttpError(409, 'plan_paused')
      const candidate = await client.query(
        "SELECT 1 FROM work_plan_inputs WHERE plan_id=$1 AND fact_id=$2 AND outcome IN ('optional','assigned')",
        [route.planId, fact.id],
      )
      if (!candidate.rowCount || !history.currentMatches || !history.inCurrentPeriod)
        throw new HttpError(409, 'backfill_no_longer_available')
    }
    await this.mayAssign(client, owner, route, fact)
    const existing =
      action === 'recheck' ? undefined : await store.forFact(client, route.planId, fact.id)
    const manual = action !== 'automatic'
    const grouping =
      policy?.kind ?? (route.definition.onMatch === 'each-change' ? 'event' : 'record')
    const reopened =
      history.currentMatches && history.inCurrentPeriod && !history.ambiguous && history.newRound
    const keepPrior =
      prior &&
      action !== 'recheck' &&
      grouping === 'record' &&
      (!['completed', 'cancelled'].includes(prior.state) || !reopened)
    const linked = existing ?? (keepPrior ? prior : undefined)
    const task = linked
      ? await store.attach(client, linked, fact, manual)
      : await store.create(client, owner, fact, route, prior, manual, budget)
    return { outcome: 'assigned', reason: linked ? 'existing_round' : null, taskId: task.taskId }
  }
  async manual(owner: TeamScope, team: string, input: RecordAssignment) {
    const digest = sha256(canonicalJson(input))
    return this.ctx.database.transaction(async (client) => {
      await requireTeam(client, owner, team)
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,102))', [
        team + ':' + input.requestId,
      ])
      const previous = (
        await client.query<{ input_digest: string; task_id: string }>(
          'SELECT input_digest,task_id FROM work_assignment_requests WHERE team_id=$1 AND request_id=$2',
          [team, input.requestId],
        )
      ).rows[0]
      if (previous) {
        if (previous.input_digest !== digest) throw new HttpError(409, 'assignment_request_changed')
        return this.ctx.assignments.get(client, owner, team, previous.task_id)
      }
      const fact = await this.ctx.businessRecords.fact(client, owner, team, input.factId),
        route = await this.route(client, fact, input.planId)
      if (input.via) {
        const via = input.via
        if (via.recordVersionId !== fact.recordVersionId || via.employeeId !== route.employeeId)
          throw new HttpError(409, 'business_action_changed')
        const { actions } = await this.actions(
          client,
          owner,
          team,
          fact.recordId,
          fact.recordVersionId,
          fact.id,
        )
        if (
          !actions.some(
            (a) =>
              a.id === via.actionId &&
              a.versionId === via.actionVersionId &&
              a.assignees.some((p) => p.planId === route.planId && p.available),
          )
        )
          throw new HttpError(409, 'business_action_changed')
      }
      const result = await this.dispatch(client, owner, route, fact, input.action, input.budget)
      if (!result.taskId) throw new HttpError(409, 'assignment_unavailable')
      await client.query(
        'INSERT INTO work_assignment_requests(team_id,request_id,input_digest,task_id,goal,action_version)VALUES($1,$2,$3,$4,$5,$6)',
        [
          team,
          input.requestId,
          digest,
          result.taskId,
          input.goal ?? null,
          input.via?.actionVersionId ?? null,
        ],
      )
      if (input.action === 'backfill')
        await client.query(
          "UPDATE work_plan_inputs SET outcome='assigned',reason='owner_backfill',task_id=$3 WHERE plan_id=$1 AND fact_id=$2",
          [input.planId, input.factId, result.taskId],
        )
      return this.ctx.assignments.get(client, owner, team, result.taskId)
    })
  }
  async next() {
    return this.ctx.database.transaction(async (client) => {
      // The source facts form a durable per-team stream. One row lock serializes each plan's cursor with its task.
      const pick = (
        await client.query<{
          plan: string
          fact: string
          position: string
          team: string
          workspace: string
          owner: string
        }>(`SELECT r.id AS plan,f.id AS fact,f.position,r.team_id AS team,w.id AS workspace,w.owner_id AS owner
        FROM team_resources r JOIN team_versions v ON v.id=r.version_id JOIN visible_teams t ON t.id=r.team_id JOIN workspaces w ON w.id=t.workspace_id
        LEFT JOIN work_plan_cursors c ON c.plan_id=r.id CROSS JOIN LATERAL(
          SELECT id,position,observed_at FROM business_source_facts WHERE team_id=r.team_id AND position>COALESCE(c.position,0) ORDER BY position LIMIT 1) f
        WHERE r.kind='plan' AND r.enabled AND NOT w.background_paused AND v.definition->'definition'->>'trigger'='record-changed'
        ORDER BY f.observed_at,r.id LIMIT 1 FOR UPDATE OF r SKIP LOCKED`)
      ).rows[0]
      if (!pick || (await backgroundPaused(client, pick.workspace))) return false
      const owner = { userId: pick.owner, workspace: { id: pick.workspace } },
        fact = await this.ctx.businessRecords.fact(client, owner, pick.team, pick.fact)
      let result: Decision
      await client.query('SAVEPOINT source_dispatch')
      try {
        const route = await this.route(client, fact, pick.plan)
        result = await this.dispatch(client, owner, route, fact, 'automatic')
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        await client.query('ROLLBACK TO SAVEPOINT source_dispatch')
        result =
          error.message === 'plan_fact_out_of_scope'
            ? skipped(error.message)
            : optional(error.message)
      }
      await client.query(
        'INSERT INTO work_plan_inputs(plan_id,fact_id,outcome,reason,task_id)VALUES($1,$2,$3,$4,$5) ON CONFLICT(plan_id,fact_id) DO NOTHING',
        [pick.plan, pick.fact, result.outcome, result.reason, result.taskId],
      )
      await client.query(
        'INSERT INTO work_plan_cursors(plan_id,position)VALUES($1,$2) ON CONFLICT(plan_id) DO UPDATE SET position=EXCLUDED.position',
        [pick.plan, pick.position],
      )
      if (result.outcome === 'optional')
        await appendWorkbenchChange(client, pick.workspace, { kind: 'workChanged' })
      return true
    })
  }
}
