import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { AssignmentSummary, HandoffRuleOffer, HandoffProposalPreview } from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import type { HandoffDelegation } from './delegation.ts'
import { selectEdition } from './commands.ts'

export function employeeChoices(task: string, offers: HandoffRuleOffer[]) {
  // Every rule can be addressed by name. Cap inline field names independently of the number of rules.
  let remaining = 64 * 1024
  const rules = offers.map(({ key, title, revision, recipient, bound, sharing }) => {
    const names = JSON.stringify(sharing.fields),
      full = Buffer.byteLength(names) <= remaining
    if (full) remaining -= Buffer.byteLength(names)
    return {
      key,
      title,
      revision,
      recipient,
      bound,
      sharing: {
        ...sharing,
        fields: full ? sharing.fields : [],
        ...(full ? {} : { fieldListOmitted: true }),
      },
    }
  })
  return {
    taskId: task,
    rules,
    instructions:
      'To delegate a specific part of this work, return {action:"request-team-handoff",taskId,target,share}. Use target {kind:"rule",key,revision} for a listed rule. For an exception, use {kind:"request",recipient,title,goal,criteria}; the owner reviews the exact request. share may contain factId and selected field names, the exact report reference with includeBody, and individual evidence references. Send only necessary material. Continue the original task when the results arrive.',
  }
}
export async function inspectIntent(
  ctx: Context,
  delegation: HandoffDelegation,
  c: PoolClient,
  owner: TeamScope,
  id: string,
): Promise<HandoffProposalPreview> {
  const i = await delegation.load(c, owner, id)
  const source = await ctx.workDeliveries.task(c, owner, i.team, i.source_task, null)
  const share = i.proposal.share
  let material = null,
    unavailable = false
  try {
    await ctx.workDeliveries.task(c, owner, i.team, i.source_task, i.sender)
    const { fact, report } = await selectEdition(ctx, c, owner, source, share, i.sender)
    material = {
      fields: Object.fromEntries(share.fields.map((key) => [key, fact!.fields[key]!])),
      version: fact?.version ?? null,
      report: report
        ? {
            title: report.title,
            version: report.version,
            body: share.report?.includeBody ? report.report.body : null,
          }
        : null,
      files: await Promise.all(
        share.evidence.map(async (ref) => ({
          ...ref,
          title: (await ctx.evidence.verifyReference(c, owner, i.team, null, ref, i.sender)).title,
        })),
      ),
    }
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    unavailable = true
  }
  const project = source.brief?.projectId
  const recipients = (
    await c.query<{ id: string; name: string; teamName: string }>(
      `SELECT e.id,e.name,t.name AS "teamName" FROM team_employees e JOIN visible_teams t ON t.id=e.team_id
    WHERE e.status='active' AND e.retirement_request IS NULL AND t.workspace_id=$1 AND t.id<>$2 AND NOT t.is_example AND t.archived_at IS NULL AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM project_members m WHERE m.project_id=$3 AND m.employee_id=e.id)) ORDER BY t.name,e.name,e.id`,
      [owner.workspace.id, i.team, project ?? null],
    )
  ).rows
  return {
    id: i.turn_id,
    status: i.status,
    reason: i.reason,
    brief: i.brief,
    sourceTask: i.source_task,
    sourceTeam: i.team,
    material,
    unavailable,
    recipients,
    reviewer: i.reviewer,
  }
}

/** Return accepted results to the original handler using that handler's current read scope. */
export async function priorDelegations(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  task: AssignmentSummary,
  employee: string,
) {
  const rows = (
    await c.query<{
      id: string
      status: string
      title: string
      handoff: string | null
      child: string | null
      target: string | null
      version: number | null
    }>(
      `SELECT i.turn_id AS id,i.status,i.brief->>'title' AS title,h.id AS handoff,h.child_task AS child,t.team_id AS target,
     (SELECT max(r.version) FROM work_report_versions r WHERE r.task_id=h.child_task AND r.status='accepted') AS version
     FROM work_handoff_intents i LEFT JOIN work_handoffs h ON h.id=i.handoff_id LEFT JOIN work_tasks t ON t.id=h.child_task
     WHERE i.source_task=$1 AND i.workspace_id=$2 AND i.sender=$3 AND (i.status IN('declined','taken-over','cancelled') OR h.settled_at IS NOT NULL)
     ORDER BY i.created_at DESC LIMIT 16`,
      [task.taskId, owner.workspace.id, employee],
    )
  ).rows
  const result = []
  for (const item of rows) {
    let report = null
    if (item.handoff && item.child && item.target && item.version) {
      try {
        const h = await ctx.handoffAccess.record(c, owner, item.handoff)
        await ctx.handoffAccess.requireReader(c, owner, h, employee)
        const child = await ctx.assignments.get(c, owner, item.target, item.child)
        const detail = await ctx.workDeliveries.detail(c, owner, child, employee, item.version)
        report = {
          id: detail.id,
          version: detail.version,
          title: detail.title,
          body: detail.report.body.slice(0, 4000),
          excerpt: detail.report.body.length > 4000,
          evidence: detail.report.evidence,
        }
      } catch (error) {
        if (!(error instanceof HttpError && error.status === 404)) throw error
      }
    }
    result.push({ requestId: item.id, status: item.status, title: item.title, report })
  }
  return result
}
