import { backgroundPaused } from '../background-control/index.ts'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { SourceScheduleInput } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { Database } from '../storage/index.ts'
import { teamAcceptsWork, type TeamScope } from '../teams/index.ts'

export type SourceCadence = {
  ruleId: string
  enabled: boolean
  everySeconds: number
  revision: number
  appliedRevision: number
}
export type ScheduleUpdate = SourceCadence & { leaseId: string }
export type CollectionTick = {
  workflowId: string
  fromCursor: string | null
  leaseId: string
  ruleId: string
  sourceId: string
  teamId: string
  workspaceId: string
  userId: string
}
const cadenceColumns =
  'rule_id AS "ruleId",enabled,every_seconds AS "everySeconds",revision,applied_revision AS "appliedRevision"'
const tickSelection = `t.workflow_id AS "workflowId",t.from_cursor AS "fromCursor",t.rule_id AS "ruleId",t.lease_id AS "leaseId",r.source_id AS "sourceId",s.team_id AS "teamId",w.id AS "workspaceId",w.owner_id AS "userId"`
export const tickOwner = (tick: CollectionTick): TeamScope => ({
  userId: tick.userId,
  workspace: { id: tick.workspaceId },
})

/** Schedules only arrange a read. The actual source cursor and result remain in the business database. */
export class CollectionSchedules {
  private readonly db: Database
  constructor(db: Database) {
    this.db = db
  }
  async current(client: PoolClient, ruleId: string) {
    return (
      (
        await client.query<SourceCadence>(
          'SELECT ' + cadenceColumns + ' FROM business_collection_schedules WHERE rule_id=$1',
          [ruleId],
        )
      ).rows[0] ?? null
    )
  }
  async set(client: PoolClient, ruleId: string, input: SourceScheduleInput) {
    // The caller holds the source rule lock, including on the first configuration.
    const old = await this.current(client, ruleId)
    if (old?.enabled === input.enabled && old.everySeconds === input.everySeconds) return old
    if ((old?.revision ?? 0) !== input.expectedRevision)
      throw new HttpError(409, 'source_schedule_changed')
    const result = await client.query<SourceCadence>(
      `INSERT INTO business_collection_schedules(rule_id,enabled,every_seconds,revision)VALUES($1,$2,$3,1)
      ON CONFLICT(rule_id) DO UPDATE SET enabled=EXCLUDED.enabled,every_seconds=EXCLUDED.every_seconds,
      revision=business_collection_schedules.revision+1,effective_at=clock_timestamp() RETURNING ` +
        cadenceColumns,
      [ruleId, input.enabled, input.everySeconds],
    )
    await client.query(
      "UPDATE business_collection_jobs SET state='failed',failure='schedule_changed',finished_at=clock_timestamp() WHERE rule_id=$1 AND state='waiting' AND NOT manual_request AND input_issued_at IS NULL",
      [ruleId],
    )
    return result.rows[0]!
  }
  async claimUpdate() {
    return (
      await this.db.pool.query<ScheduleUpdate>(
        `WITH candidate AS(
      SELECT rule_id FROM business_collection_schedules WHERE revision<>applied_revision AND (lease_until IS NULL OR lease_until<=clock_timestamp())
      ORDER BY effective_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      UPDATE business_collection_schedules s SET lease_id=$1,lease_until=clock_timestamp()+interval '30 seconds'
      FROM candidate c WHERE s.rule_id=c.rule_id RETURNING s.rule_id AS "ruleId",s.enabled,s.every_seconds AS "everySeconds",s.revision,s.applied_revision AS "appliedRevision",s.lease_id AS "leaseId"`,
        [randomUUID()],
      )
    ).rows[0]
  }
  async reconcile(update: ScheduleUpdate, publish: (cadence: SourceCadence) => Promise<void>) {
    return this.db.transaction(async (client) => {
      // Serialize the remote update with edits and later publishers even if a worker loses its lease.
      const row = (
        await client.query<SourceCadence>(
          'SELECT ' +
            cadenceColumns +
            ' FROM business_collection_schedules WHERE rule_id=$1 AND lease_id=$2 FOR UPDATE',
          [update.ruleId, update.leaseId],
        )
      ).rows[0]
      if (!row) return
      await publish(row)
      await client.query(
        'UPDATE business_collection_schedules SET applied_revision=$2,lease_until=NULL,lease_id=NULL WHERE rule_id=$1',
        [row.ruleId, row.revision],
      )
    })
  }
  async fire(ruleId: string, revision: number, workflowId: string, runId: string) {
    return this.db.transaction(async (client) => {
      const schedule = (
        await client.query<SourceCadence>(
          'SELECT ' +
            cadenceColumns +
            ' FROM business_collection_schedules WHERE rule_id=$1 FOR UPDATE',
          [ruleId],
        )
      ).rows[0]
      if (!schedule) return 'unknown'
      const prior = (
        await client.query<{ state: string }>(
          'SELECT state FROM business_collection_ticks WHERE workflow_id=$1',
          [workflowId],
        )
      ).rows[0]
      if (prior) return prior.state
      const pending = await client.query(
        `SELECT 1 FROM business_collection_ticks t LEFT JOIN business_collection_jobs j ON j.id=t.node_job
        WHERE t.rule_id=$1 AND (t.state IN ('queued','reading') OR (t.state='delegated' AND j.state='waiting')) LIMIT 1`,
        [ruleId],
      )
      const scope = (
        await client.query<{ workspace: string; team: string }>(
          'SELECT t.workspace_id AS workspace,t.id AS team FROM business_sync_rules r JOIN business_sources s ON s.id=r.source_id JOIN visible_teams t ON t.id=s.team_id WHERE r.id=$1',
          [ruleId],
        )
      ).rows[0]!
      const reason = !(await teamAcceptsWork(client, scope.team))
        ? 'team_archived'
        : (await backgroundPaused(client, scope.workspace))
          ? 'workspace_paused'
          : !schedule.enabled || schedule.revision !== revision
            ? 'schedule_changed'
            : pending.rowCount
              ? 'read_already_pending'
              : null
      await client.query(
        `INSERT INTO business_collection_ticks(workflow_id,run_id,rule_id,revision,state,from_cursor,reason,finished_at)
        SELECT $1,$2,id,$4,$5,cursor_value,$6,CASE WHEN $6::text IS NULL THEN NULL ELSE clock_timestamp() END FROM business_sync_rules WHERE id=$3`,
        [workflowId, runId, ruleId, revision, reason ? 'skipped' : 'queued', reason],
      )
      return reason ? 'skipped' : 'queued'
    })
  }
  async claimRead() {
    return (
      await this.db.pool.query<CollectionTick>(
        `WITH candidate AS (
        SELECT t.workflow_id FROM business_collection_ticks t JOIN business_sync_rules r ON r.id=t.rule_id JOIN business_sources s ON s.id=r.source_id JOIN visible_teams tm ON tm.id=s.team_id JOIN workspaces w ON w.id=tm.workspace_id
        WHERE tm.archived_at IS NULL AND NOT w.background_paused AND (t.state='queued' OR (t.state='reading' AND t.lease_until<clock_timestamp()))
        ORDER BY t.created_at,t.workflow_id LIMIT 1 FOR UPDATE OF t SKIP LOCKED), reserved AS(
        UPDATE business_collection_ticks t SET state='reading',lease_id=$1,lease_until=clock_timestamp()+interval '45 seconds'
        FROM candidate c WHERE c.workflow_id=t.workflow_id RETURNING t.*)
      SELECT ` +
          tickSelection +
          ` FROM reserved t JOIN business_sync_rules r ON r.id=t.rule_id JOIN business_sources s ON s.id=r.source_id
      JOIN visible_teams tm ON tm.id=s.team_id JOIN workspaces w ON w.id=tm.workspace_id`,
        [randomUUID()],
      )
    ).rows[0]
  }
  async admissible(
    client: PoolClient,
    tick: CollectionTick,
    cursor: string | null,
    starting = true,
  ) {
    if (starting && !(await teamAcceptsWork(client, tick.teamId))) {
      await this.finish(client, tick, 'skipped', null, 'team_archived')
      return false
    }
    if (starting && (await backgroundPaused(client, tick.workspaceId, false))) {
      await this.finish(client, tick, 'skipped', null, 'workspace_paused')
      return false
    }
    const row = (
      await client.query<{ enabled: boolean; current: number; revision: number }>(
        `SELECT s.enabled,s.revision AS current,t.revision FROM business_collection_ticks t JOIN business_collection_schedules s ON s.rule_id=t.rule_id
      WHERE t.workflow_id=$1 AND t.lease_id=$2 AND t.state='reading' FOR UPDATE OF t FOR SHARE OF s`,
        [tick.workflowId, tick.leaseId],
      )
    ).rows[0]
    if (!row) return false
    if (row.enabled && row.current === row.revision && cursor === tick.fromCursor) return true
    await this.finish(
      client,
      tick,
      'skipped',
      null,
      cursor !== tick.fromCursor ? 'source_already_advanced' : 'schedule_changed',
    )
    return false
  }
  async finish(
    client: PoolClient,
    tick: CollectionTick,
    state: 'complete' | 'failed' | 'skipped' | 'delegated',
    receipt: unknown,
    reason: string | null = null,
    nodeJob: string | null = null,
  ) {
    await client.query(
      `UPDATE business_collection_ticks SET state=$3,receipt=$4,reason=$5,node_job=$6,lease_until=NULL,
      finished_at=CASE WHEN $3='delegated' THEN NULL ELSE clock_timestamp() END WHERE workflow_id=$1 AND lease_id=$2 AND state='reading'`,
      [tick.workflowId, tick.leaseId, state, receipt, reason, nodeJob],
    )
  }
  async last(client: PoolClient, ruleId: string) {
    return (
      (
        await client.query(
          `SELECT t.workflow_id AS "workflowId",t.run_id AS "runId",t.revision,
      CASE WHEN t.state='delegated' AND j.state IN ('complete','failed') THEN j.state ELSE t.state END AS state,
      COALESCE(t.reason,j.failure) AS reason,COALESCE(t.receipt,j.receipt) AS receipt,t.created_at AS "createdAt",COALESCE(t.finished_at,j.finished_at) AS "finishedAt"
      FROM business_collection_ticks t LEFT JOIN business_collection_jobs j ON j.id=t.node_job WHERE t.rule_id=$1 ORDER BY t.created_at DESC,t.workflow_id DESC LIMIT 1`,
          [ruleId],
        )
      ).rows[0] ?? null
    )
  }
}
