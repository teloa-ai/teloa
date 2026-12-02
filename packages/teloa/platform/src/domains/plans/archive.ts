import type { Context } from 'cordis'
import { changePlanArchive, type PlanArchiveReceipt } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireFormalTeam } from '../teams/index.ts'

export function mountPlanArchive(ctx: Context, path: string) {
  ctx.http.route(ctx, 'POST', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const parsed = changePlanArchive.safeParse(await jsonBody(request))
    if (!parsed.success) throw new HttpError(422, 'invalid_plan_archive')
    const { requestId: submitted, ...change } = parsed.data
    const requestId = submitted.toLowerCase(),
      digest = sha256(canonicalJson(change))
    return ctx.database.transaction(async (c): Promise<PlanArchiveReceipt> => {
      const { id: teamId } = await requireFormalTeam(c, owner, params.team!)
      const plan = (
        await c.query<{
          id: string
          enabled: boolean
          version_id: string
          plan_archive_revision: number
          plan_archived_at: Date | null
        }>(
          `SELECT id,enabled,version_id,plan_archive_revision,plan_archived_at FROM team_resources
           WHERE team_id=$1 AND id::text=$2 AND kind='plan' FOR UPDATE`,
          [teamId, params.plan],
        )
      ).rows[0]
      if (!plan) throw new HttpError(404, 'plan_not_found')
      const saved = (
        await c.query<{ digest: string; receipt: PlanArchiveReceipt }>(
          'SELECT digest,receipt FROM work_plan_archive_requests WHERE plan_id=$1 AND request_id=$2',
          [plan.id, requestId],
        )
      ).rows[0]
      if (saved) {
        if (saved.digest !== digest) throw new HttpError(409, 'request_conflict')
        return saved.receipt
      }
      const configuration = (
        await c.query<{ assigneeRevision: number; timezone: string | null }>(
          `SELECT COALESCE(a.revision,0) AS "assigneeRevision",s.timezone FROM team_resources r
           LEFT JOIN team_plan_assignees a ON a.plan_id=r.id
           LEFT JOIN work_plan_schedules s ON s.plan_id=r.id WHERE r.id=$1`,
          [plan.id],
        )
      ).rows[0]!
      if (
        plan.enabled ||
        plan.plan_archive_revision !== change.expectedArchiveRevision ||
        plan.version_id !== change.expectedVersionId ||
        configuration.assigneeRevision !== change.expectedAssigneeRevision ||
        configuration.timezone !== change.expectedTimezone ||
        Boolean(plan.plan_archived_at) !== (change.action === 'restore')
      )
        throw new HttpError(409, 'plan_archive_changed')
      const update = (
        await c.query<{ at: Date | null; revision: number }>(
          `UPDATE team_resources SET plan_archived_at=CASE WHEN $2 THEN clock_timestamp() END,
             plan_archive_revision=plan_archive_revision+1 WHERE id=$1
           RETURNING plan_archived_at AS at,plan_archive_revision AS revision`,
          [plan.id, change.action === 'archive'],
        )
      ).rows[0]!
      const receipt = {
        requestId,
        planId: plan.id,
        teamId,
        archiveRevision: update.revision,
        archivedAt: update.at?.toISOString() ?? null,
      }
      await c.query(
        'INSERT INTO work_plan_archive_requests(plan_id,request_id,digest,receipt) VALUES($1,$2,$3,$4)',
        [plan.id, requestId, digest, receipt],
      )
      await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
      return receipt
    })
  })
}
