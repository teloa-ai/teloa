import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  AssignmentSummary,
  DeliveryActor,
  ReportDetail,
  ReportHeader,
  WorkReport,
  WorkDelivery,
} from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

const header = 'r.id,r.version,r.title,r.status,r.author,r.created_at AS "createdAt"'
export class ReportStore {
  readonly ctx: Context
  constructor(ctx: Context) {
    this.ctx = ctx
  }
  async task(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    id: string,
    employee: string | null,
    lock = false,
  ) {
    if (lock) {
      await client.query(
        'SELECT t.id FROM work_tasks t JOIN teams s ON s.id=t.team_id JOIN workspaces w ON w.id=s.workspace_id WHERE t.id::text=$1 AND s.id::text=$2 AND w.id=$3 AND w.owner_id=$4 FOR NO KEY UPDATE OF t',
        [id, team, owner.workspace.id, owner.userId],
      )
    }
    const task = await this.ctx.assignments.get(client, owner, team, id)
    if (employee !== null) {
      if (
        task.employeeId !== employee &&
        !(task.reviewer.kind === 'employee' && task.reviewer.employeeId === employee)
      )
        throw new HttpError(404, 'assignment_not_found')
      if (task.brief?.kind === 'handoff') {
        const h = await this.ctx.handoffAccess.record(client, owner, task.brief.id)
        await this.ctx.handoffAccess.requireReader(client, owner, h, employee)
      } else if (task.brief?.kind === 'project') {
        await this.ctx.projectAssignments.requireMember(
          client,
          owner,
          task.brief.projectId,
          employee,
          team,
        )
      } else if (task.factId) {
        const basis = await this.ctx.businessRecords.fact(client, owner, team, task.factId)
        await this.ctx.recordVisibility.require(
          client,
          owner,
          team,
          employee,
          basis.recordTypeId,
          basis.sourceId,
        )
      } else {
        await this.ctx.recordVisibility.actor(client, owner, team, employee)
      }
    }
    return task
  }
  async history(
    owner: TeamScope,
    team: string,
    id: string,
    employee: string | null,
    before: number | null,
  ): Promise<WorkDelivery> {
    return this.ctx.database.transaction(async (client) => {
      const task = await this.task(client, owner, team, id, employee)
      const shared =
        employee && task.brief?.kind === 'handoff'
          ? (
              await this.ctx.handoffAccess.materials(
                client,
                owner,
                await this.ctx.handoffAccess.record(client, owner, task.brief.id),
                employee,
              )
            ).flatMap((e) => e.files.map((f) => f.id))
          : []
      const visible = `r.task_id=$1 AND ($2::uuid IS NULL OR NOT EXISTS(
        SELECT 1 FROM work_report_evidence ref JOIN business_evidence e ON e.id=ref.evidence_id JOIN business_record_index b ON b.id=e.record_id
        WHERE ref.report_id=r.id AND NOT(e.id=ANY($3::uuid[])) AND NOT EXISTS(SELECT 1 FROM business_record_grants g WHERE g.team_id=b.team_id AND
          g.employee_id=$2 AND g.record_type_id=b.record_type_id AND (g.source_id IS NULL OR g.source_id=b.source_id) AND g.evidence AND g.revoked_at IS NULL)))`
      const list = await client.query<ReportHeader>(
        'SELECT ' +
          header +
          ' FROM work_report_versions r WHERE ' +
          visible +
          ' AND ($4::integer IS NULL OR r.version<$4) ORDER BY r.version DESC LIMIT 51',
        [id, employee, shared, before],
      )
      const versions = list.rows.slice(0, 50)
      const latestVersion =
        before === null
          ? (versions[0]?.version ?? 0)
          : (
              await client.query<{ version: number }>(
                'SELECT COALESCE(MAX(r.version),0) AS version FROM work_report_versions r WHERE ' +
                  visible,
                [id, employee, shared],
              )
            ).rows[0]!.version
      return {
        task,
        versions,
        latestVersion,
        nextBefore: list.rows.length > 50 ? versions.at(-1)!.version : null,
      }
    })
  }
  async latest(client: PoolClient, task: string) {
    return (
      await client.query<ReportHeader>(
        'SELECT ' +
          header +
          ' FROM work_report_versions r WHERE r.task_id=$1 ORDER BY r.version DESC LIMIT 1',
        [task],
      )
    ).rows[0]
  }
  async detail(
    client: PoolClient,
    owner: TeamScope,
    task: AssignmentSummary,
    employee: string | null,
    version: number,
  ): Promise<ReportDetail> {
    const row = (
      await client.query<
        ReportHeader & {
          body: string
          factId: string | null
          recordVersionId: string | null
          briefId: string | null
          occurrenceId: string | null
          gaps: WorkReport['gaps']
          resolutions: WorkReport['resolutions'] | null
        }
      >(
        'SELECT ' +
          header +
          ',r.body,r.basis AS "factId",f.version_id AS "recordVersionId",r.occurrence_id AS "occurrenceId",r.brief_id AS "briefId",r.gaps,r.resolutions FROM work_report_versions r LEFT JOIN business_source_facts f ON f.id=r.basis WHERE r.task_id=$1 AND r.version=$2',
        [task.taskId, version],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'report_version_missing')
    const { body, factId, recordVersionId, occurrenceId, briefId, gaps, resolutions, ...summary } =
      row
    if (
      (!briefId && !occurrenceId && (!factId || !recordVersionId)) ||
      (occurrenceId && !task.planId)
    )
      throw new HttpError(409, 'report_basis_changed')
    const evidence = (
      await client.query<WorkReport['evidence'][number]>(
        'SELECT evidence_id AS id,record_version AS "recordVersionId",digest FROM work_report_evidence WHERE report_id=$1 ORDER BY ordinal',
        [row.id],
      )
    ).rows
    const report: WorkReport = {
      title: row.title,
      body,
      basis: briefId
        ? { briefId }
        : occurrenceId
          ? { planId: task.planId!, occurrenceId }
          : { factId: factId!, recordVersionId: recordVersionId! },
      evidence,
      gaps,
      ...(resolutions ? { resolutions } : {}),
    }
    const files = await this.verify(client, owner, task, employee, report)
    const decisions = (
      await client.query<ReportDetail['decisions'][number]>(
        'SELECT decision,actor,reason,created_at AS "createdAt" FROM work_report_decisions WHERE report_id=$1 ORDER BY id',
        [row.id],
      )
    ).rows
    return { ...summary, taskId: task.taskId, report, files, decisions }
  }
  async verify(
    client: PoolClient,
    owner: TeamScope,
    task: AssignmentSummary,
    employee: string | null,
    report: WorkReport,
  ) {
    if ('briefId' in report.basis) {
      if (task.brief?.id !== report.basis.briefId) throw new HttpError(409, 'report_basis_changed')
    } else if ('occurrenceId' in report.basis) {
      if (task.occurrence?.id !== report.basis.occurrenceId || task.planId !== report.basis.planId)
        throw new HttpError(409, 'report_basis_changed')
    } else {
      if (!task.recordId) throw new HttpError(409, 'report_basis_changed')
      const fact = await this.ctx.businessRecords.fact(
        client,
        owner,
        task.teamId,
        report.basis.factId,
      )
      if (fact.recordId !== task.recordId || fact.recordVersionId !== report.basis.recordVersionId)
        throw new HttpError(409, 'report_basis_changed')
      await this.ctx.recordVisibility.require(
        client,
        owner,
        task.teamId,
        employee,
        fact.recordTypeId,
        fact.sourceId,
      )
    }
    const files = []
    for (const ref of report.evidence) {
      const shared =
        task.brief?.kind === 'handoff'
          ? await this.ctx.handoffAccess.verifyFile(client, owner, task.brief.id, employee, ref)
          : null
      const file =
        shared ??
        (await this.ctx.evidence.verifyReference(
          client,
          owner,
          task.teamId,
          task.recordId,
          ref,
          employee,
        ))
      files.push(file)
    }
    return files
  }
  async save(
    client: PoolClient,
    task: AssignmentSummary,
    version: number,
    actor: DeliveryActor,
    report: WorkReport,
  ) {
    const id = randomUUID()
    await client.query(
      "INSERT INTO work_report_versions(id,task_id,version,title,body,basis,author,gaps,status,resolutions,occurrence_id,brief_id)VALUES($1,$2,$3,$4,$5,$6,$7,$8,'submitted',$9,$10,$11)",
      [
        id,
        task.taskId,
        version,
        report.title,
        report.body,
        'factId' in report.basis ? report.basis.factId : null,
        actor,
        JSON.stringify(report.gaps),
        report.resolutions ? JSON.stringify(report.resolutions) : null,
        'occurrenceId' in report.basis ? report.basis.occurrenceId : null,
        'briefId' in report.basis ? report.basis.briefId : null,
      ],
    )
    for (const [ordinal, ref] of report.evidence.entries())
      await client.query(
        'INSERT INTO work_report_evidence(report_id,ordinal,evidence_id,record_version,digest)VALUES($1,$2,$3,$4,$5)',
        [id, ordinal, ref.id, ref.recordVersionId, ref.digest],
      )
    if ('factId' in report.basis)
      await client.query(
        'INSERT INTO work_assignment_facts(task_id,fact_id)VALUES($1,$2)ON CONFLICT DO NOTHING',
        [task.taskId, report.basis.factId],
      )
    return id
  }
  async attention(
    client: PoolClient,
    owner: TeamScope,
    task: AssignmentSummary,
    reportId: string,
    needed: boolean,
  ) {
    if (needed)
      await client.query(
        `INSERT INTO attention_entries(id,owner_id,workspace_id,source_kind,source_id,category,title)VALUES($1,$2,$3,'work-report',$1,'review',$4)
      ON CONFLICT(workspace_id,source_kind,source_id) DO UPDATE SET resolved_at=NULL`,
        [reportId, owner.userId, owner.workspace.id, task.title],
      )
    else
      await client.query(
        'UPDATE attention_entries SET resolved_at=now() WHERE id=$1 AND workspace_id=$2 AND resolved_at IS NULL',
        [reportId, owner.workspace.id],
      )
    await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
  }
}
