import type { PoolClient } from 'pg'
import type { HandoffSummary, HandoffSourceUpdate } from '@teloa/protocol'
import type { Context } from 'cordis'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

/** A new source version can prompt the sender. The recipient's fixed editions stay untouched. */
export async function sourcePublished(
  client: PoolClient,
  owner: TeamScope,
  team: string,
  ids: string[],
) {
  const inserted = await client.query(
    `WITH candidates AS (
    SELECT h.id,h.workspace_id,f.id AS fact_id,t.title FROM business_source_facts f
    JOIN business_record_versions v ON v.id=f.version_id
    JOIN work_assignments a ON a.record_id=f.record_id AND a.team_id=f.team_id
    JOIN work_handoffs h ON h.source_task=a.task_id AND h.workspace_id=$1 AND h.settled_at IS NULL
    JOIN work_tasks t ON t.id=h.child_task
    WHERE f.team_id=$2 AND f.id=ANY($3::uuid[]) AND f.disposition='current-at-ingest' AND EXISTS (
      SELECT 1 FROM work_handoff_editions e LEFT JOIN work_report_versions r ON r.id=e.report_id
      JOIN business_source_facts pinned ON pinned.id=COALESCE(e.fact_id,r.basis)
      JOIN business_record_versions old ON old.id=pinned.version_id
      WHERE e.handoff_id=h.id AND e.active AND e.created_at<=f.observed_at AND pinned.record_id=f.record_id
      AND pinned.position<f.position AND old.id<>v.id AND (old.withdrawn<>v.withdrawn OR r.id IS NOT NULL
      OR EXISTS(SELECT 1 FROM unnest(e.field_names) field WHERE (old.fields->field) IS DISTINCT FROM (v.fields->field))))
    ORDER BY h.id FOR SHARE OF h
  ),updates AS (
    INSERT INTO work_handoff_source_updates(handoff_id,fact_id) SELECT id,fact_id FROM candidates
    ON CONFLICT(handoff_id,fact_id)DO NOTHING RETURNING id,handoff_id,fact_id
  ) INSERT INTO attention_entries(id,owner_id,workspace_id,source_kind,source_id,category,title)
    SELECT u.id,$4,c.workspace_id,'handoff-source',u.id,'handoff-source',c.title FROM updates u
    JOIN candidates c ON c.id=u.handoff_id AND c.fact_id=u.fact_id`,
    [owner.workspace.id, team, ids, owner.userId],
  )
  if (inserted.rowCount)
    await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
}

export async function sourceUpdates(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  h: HandoffSummary,
  employee: string | null,
  before: string | null,
) {
  if (employee !== null) {
    if (employee !== h.senderId) throw new HttpError(404, 'handoff_source_not_visible')
    await ctx.handoffAccess.requireReader(client, owner, h, employee)
  }
  const rows = (
    await client.query<
      HandoffSourceUpdate & { position: string; recordTypeId: string; sourceId: string | null }
    >(
      `SELECT n.id,n.fact_id AS "factId",n.decision,n.reason,n.created_at AS "createdAt",n.edition_id AS "editionId",
    f.record_id AS "recordId",v.id AS "recordVersionId",v.version,v.withdrawn,f.position::text,
    idx.record_type_id AS "recordTypeId",idx.source_id AS "sourceId"
    FROM work_handoff_source_updates n JOIN business_source_facts f ON f.id=n.fact_id
    JOIN business_record_index idx ON idx.id=f.record_id JOIN business_record_versions v ON v.id=f.version_id
    WHERE n.handoff_id=$1 AND ($2::bigint IS NULL OR f.position<$2) ORDER BY f.position DESC LIMIT 51`,
      [h.id, before],
    )
  ).rows
  if (employee && rows.length)
    await ctx.recordVisibility.require(
      client,
      owner,
      h.sourceTeam,
      employee,
      rows[0]!.recordTypeId,
      rows[0]!.sourceId,
    )
  const items: HandoffSourceUpdate[] = rows.slice(0, 50).map((r) => ({
    id: r.id,
    factId: r.factId,
    decision: r.decision,
    reason: r.reason,
    createdAt: r.createdAt,
    editionId: r.editionId,
    recordId: r.recordId,
    recordVersionId: r.recordVersionId,
    version: r.version,
    withdrawn: r.withdrawn,
  }))
  return { items, next: rows.length > 50 ? rows[49]!.position : null }
}

/** Repeated source pages and repeated owner decisions both retain the original decision receipt. */
export async function resolveSourceUpdates(
  client: PoolClient,
  owner: TeamScope,
  handoff: string,
  decision: 'kept' | 'shared' | 'closed',
  reason: string,
  selected: { notice?: string; factId?: string; edition?: string } = {},
) {
  const rows = await client.query<{ id: string }>(
    `UPDATE work_handoff_source_updates n SET decision=$2,reason=$3,edition_id=$4,resolved_at=clock_timestamp()
    WHERE n.handoff_id=$1 AND n.resolved_at IS NULL AND ($5::uuid IS NULL OR n.id=$5) AND
    ($6::uuid IS NULL OR EXISTS(SELECT 1 FROM business_source_facts pinned JOIN business_source_facts candidate ON candidate.id=n.fact_id AND candidate.record_id=pinned.record_id AND candidate.position<=pinned.position WHERE pinned.id=$6)) RETURNING n.id`,
    [
      handoff,
      decision,
      reason,
      selected.edition ?? null,
      selected.notice ?? null,
      selected.factId ?? null,
    ],
  )
  if (!rows.rowCount) {
    if (selected.notice) throw new HttpError(409, 'handoff_source_already_handled')
    return
  }
  await client.query(
    "UPDATE attention_entries SET resolved_at=clock_timestamp() WHERE workspace_id=$1 AND source_kind='handoff-source' AND source_id=ANY($2::uuid[])",
    [owner.workspace.id, rows.rows.map((r) => r.id)],
  )
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
}
