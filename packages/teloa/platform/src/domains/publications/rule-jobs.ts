import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { PublicationRuleDefinition } from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import { destination, preparePublication } from './sources.ts'
import type { ArtifactPublications } from './store.ts'

interface Job {
  id: string
  rule_id: string
  revision: number
  report_id: string
  task_id: string
  team_id: string
  version: number
  workspace_id: string
  owner_id: string
  enabled: boolean
  current_revision: number
  definition: PublicationRuleDefinition
}

/** Capture and process are separate transactions so that publication can never undo a valid acceptance. */
export async function runPublicationJob(ctx: Context, c: PoolClient, copies: ArtifactPublications) {
  const job = (
    await c.query<Job>(`SELECT j.id,j.rule_id,j.revision,j.report_id,r.workspace_id,r.owner_id,r.enabled,r.revision AS current_revision,
    rv.definition,s.task_id,a.team_id,s.version FROM project_publication_rules r JOIN project_publication_jobs j ON j.rule_id=r.id
    JOIN project_publication_rule_versions rv ON rv.rule_id=j.rule_id AND rv.revision=j.revision
    JOIN work_report_versions s ON s.id=j.report_id JOIN work_assignments a ON a.task_id=s.task_id
    WHERE j.state='pending' ORDER BY j.created_at,j.id LIMIT 1 FOR SHARE OF r SKIP LOCKED FOR UPDATE OF j SKIP LOCKED`)
  ).rows[0]
  if (!job) return false
  const owner = { userId: job.owner_id, workspace: { id: job.workspace_id } }
  let state: 'completed' | 'failed' | 'cancelled' = 'cancelled',
    reason: string | null = 'rule_changed',
    publication: string | null = null
  if (job.enabled && job.revision === job.current_revision) {
    await c.query('SAVEPOINT make_publication')
    try {
      const task = await ctx.workDeliveries.task(c, owner, job.team_id, job.task_id, null, true)
      const version = await ctx.workDeliveries.detail(c, owner, task, null, job.version)
      if (version.id !== job.report_id || version.status !== 'accepted')
        throw new HttpError(409, 'report_acceptance_changed')
      await destination(c, owner, { kind: 'project', id: job.definition.projectId })
      const mixed = await c.query(
        `WITH RECURSIVE chain(task_id) AS (SELECT $1::uuid UNION
        SELECT h.source_task FROM work_handoffs h JOIN chain a ON a.task_id=h.child_task)
        SELECT 1 FROM chain item JOIN work_assignments a ON a.task_id=item.task_id LEFT JOIN work_briefs b ON b.id=a.brief_id
        WHERE b.project_id IS DISTINCT FROM $2::uuid LIMIT 1`,
        [task.taskId, job.definition.projectId],
      )
      if (mixed.rowCount) throw new HttpError(409, 'publication_mixed_projects')
      const choice = {
        source: {
          kind: 'report' as const,
          teamId: job.team_id,
          taskId: job.task_id,
          version: job.version,
        },
        target: job.definition.target,
        fields: [],
        attachments: version.files
          .filter((f) => job.definition.evidenceIds.includes(f.id))
          .map((f) => f.id),
      }
      const { preview } = await preparePublication(ctx, c, owner, choice)
      const result = await copies.publish(c, owner, {
        ...choice,
        requestId: job.id,
        digest: preview.digest,
      })
      publication = result.id
      state = 'completed'
      reason = null
    } catch (error) {
      await c.query('ROLLBACK TO SAVEPOINT make_publication')
      if (!(error instanceof HttpError)) throw error
      reason = error.message
      state = reason === 'report_acceptance_changed' ? 'cancelled' : 'failed'
    }
    await c.query('RELEASE SAVEPOINT make_publication')
  }
  await c.query(
    'UPDATE project_publication_jobs SET state=$2,reason=$3,publication_id=$4,attempts=attempts+1,updated_at=clock_timestamp() WHERE id=$1',
    [job.id, state, reason, publication],
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  return true
}
