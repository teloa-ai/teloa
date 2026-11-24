import type { PoolClient } from 'pg'
import type { RecordChangeDetail, RecordChangeReceipt, RecordChangeSummary } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'

const columns = `c.id AS "changeId",c.team_id AS "teamId",c.employee_id AS "employeeId",c.task_id AS "taskId",e.turn_id AS "turnId",
  e.revision,CASE WHEN e.revision=c.revision THEN c.state ELSE 'draft' END AS state,e.digest,e.title,c.created_at AS "createdAt"`
const joined = ' FROM business_changes c JOIN business_change_editions e ON e.change_id=c.id '
const current = joined + ' AND e.revision=c.revision '
export async function detail(
  client: PoolClient,
  team: string,
  id: string,
  lock = false,
  edition: number | null = null,
) {
  const row = (
    await client.query<RecordChangeDetail>(
      'SELECT ' +
        columns +
        ',e.edits,c.revision AS "currentRevision",CASE WHEN e.revision=c.revision THEN c.decided_by END AS "decidedBy",CASE WHEN e.revision=c.revision THEN c.results END AS results' +
        joined +
        ' AND e.revision=coalesce($3::integer,c.revision) ' +
        'WHERE c.team_id=$1 AND c.id::text=$2' +
        (lock ? ' FOR UPDATE OF c' : ''),
      [team, id, edition],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'record_change_not_found')
  return row
}
export async function listChanges(
  client: PoolClient,
  team: string,
  task: string | null,
  before: string | null,
  fact: string | null,
  history: string | null,
) {
  const { rows } = await client.query<RecordChangeSummary & { total: number; count: number }>(
    `WITH scoped AS (
    SELECT ` +
      columns +
      `,jsonb_array_length(e.edits) AS count,COUNT(*) OVER()::integer AS total` +
      current +
      `
    WHERE c.team_id=$1 AND ($2::text IS NULL OR c.task_id::text=$2)
      AND ($4::text IS NULL OR EXISTS(SELECT 1 FROM business_change_targets b WHERE b.change_id=c.id AND b.revision=c.revision AND b.base_fact::text=$4))
      AND ($5::text='all' OR (c.state IN ('adopted','rejected'))=($5::text='yes')))
    SELECT * FROM scoped WHERE $3::text IS NULL OR ("createdAt","changeId")<
      (SELECT x.created_at,x.id FROM business_changes x WHERE x.team_id=$1 AND x.id::text=$3)
    ORDER BY "createdAt" DESC,"changeId" DESC LIMIT 21`,
    [team, task, before, fact, history ?? 'pending'],
  )
  return {
    items: rows.slice(0, 20).map((row) => ({
      id: row.changeId,
      title: row.title,
      revision: row.revision,
      digest: row.digest,
      state: row.state,
      count: row.count,
      createdAt: row.createdAt,
      teamId: row.teamId,
      taskId: row.taskId,
      employeeId: row.employeeId,
      turnId: row.turnId,
    })),
    next: rows.length > 20 ? rows[19]!.changeId : null,
    total: rows[0]?.total ?? 0,
  }
}
/** Taken under the team fact-stream lock; the resource locks also cover a simultaneous definition update. */
export async function currentBasis(client: PoolClient, id: string, rev: number, hold = true) {
  const targets = (
    await client.query<{ matches: boolean }>(
      `SELECT (r.current_fact_id=b.base_fact AND t.version_id=b.definition_version) AS matches
    FROM business_change_targets b JOIN business_record_index r ON r.id=b.record_id JOIN team_resources t ON t.id=b.record_type
    WHERE b.change_id=$1 AND b.revision=$2 ORDER BY t.id,r.id` + (hold ? ' FOR SHARE OF t,r' : ''),
      [id, rev],
    )
  ).rows
  return targets.length > 0 && targets.every((t) => t.matches)
}
export function receipt(
  row: Pick<RecordChangeReceipt, 'changeId' | 'revision' | 'digest' | 'state'>,
): RecordChangeReceipt {
  return { changeId: row.changeId, revision: row.revision, digest: row.digest, state: row.state }
}
export async function notifyReview(client: PoolClient, owner: TeamScope, row: RecordChangeSummary) {
  await client.query(
    `INSERT INTO attention_entries(id,owner_id,workspace_id,source_kind,source_id,category,title)
    VALUES($1,$2,$3,'record-change',$1,$4,$5) ON CONFLICT(workspace_id,source_kind,source_id)
    DO UPDATE SET category=EXCLUDED.category,title=EXCLUDED.title,resolved_at=NULL`,
    [
      row.changeId,
      owner.userId,
      owner.workspace.id,
      row.state === 'expired' ? 'record-change-expired' : 'record-change',
      row.title,
    ],
  )
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
}
export async function expire(client: PoolClient, owner: TeamScope, row: RecordChangeDetail) {
  if (row.state !== 'submitted' && row.state !== 'draft') return row
  await client.query("UPDATE business_changes SET state='expired' WHERE id=$1", [row.changeId])
  const updated = { ...row, state: 'expired' as const }
  if (row.state === 'submitted') await notifyReview(client, owner, updated)
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
  return updated
}
