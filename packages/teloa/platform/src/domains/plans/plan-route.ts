import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  reviewMethod,
  versionKey,
  type TeamResource,
  type ReviewMethod,
  type BusinessFact,
} from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { AssignmentRoute } from '../assignments/index.ts'
type Plan = Extract<TeamResource, { kind: 'plan' }>
export type Route = AssignmentRoute & {
  definition: Plan['definition']
  activeEmployee: boolean
  enabled: boolean
}
export async function planRoute(
  ctx: Context,
  client: PoolClient,
  teamId: string,
  planId: string,
  fact: BusinessFact | null,
): Promise<Route> {
  const planState = (
    await client.query<{ enabled: boolean; settings: { reviewer?: ReviewMethod } }>(
      "SELECT enabled,settings FROM team_resources WHERE id::text=$1 AND team_id=$2 AND kind='plan' FOR SHARE",
      [planId, teamId],
    )
  ).rows[0]
  if (!planState) throw new HttpError(404, 'plan_not_found')
  const resources = await ctx.teamResources.adopted(client, teamId),
    adopted = resources.find((r) => r.id === planId),
    plan = adopted?.resource
  if (
    !adopted ||
    plan?.kind !== 'plan' ||
    plan.definition.trigger !== (fact ? 'record-changed' : 'schedule')
  )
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
    fact &&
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
      `SELECT p.id,p.status FROM team_plan_assignees a JOIN team_employees p ON p.id=a.employee_id AND p.team_id=a.team_id
       WHERE a.team_id=$1 AND a.plan_id=$2 FOR SHARE OF p`,
      [teamId, planId],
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
