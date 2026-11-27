import { Readable } from 'node:stream'
import { canonicalJson, sha256, type HandoffDownload } from '@teloa/protocol/node'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  HandoffSummary,
  HandoffMaterial,
  HandoffFile,
  DeliveryActor,
  DeliveryCommand,
  DeliveryReceipt,
} from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { holdSource, releaseSource } from './hold.ts'
import { clearMaterialWait, requestMaterial, resumeWithMaterial } from './material-waits.ts'

const columns = `h.id,h.final_report_id AS "finalReportId",h.source_task AS "sourceTask",s.team_id AS "sourceTeam",h.child_task AS "childTask",
  a.team_id AS "targetTeam",a.employee_id AS "employeeId",t.title,t.state,h.revision,b.project_id AS "projectId",h.sender_employee AS "senderId"`
const tables = ` FROM work_handoffs h JOIN work_assignments s ON s.task_id=h.source_task
  JOIN work_assignments a ON a.task_id=h.child_task JOIN work_tasks t ON t.id=a.task_id JOIN work_briefs b ON b.id=h.id
  JOIN workspaces w ON w.id=h.workspace_id `

function materialBytes({ fields, report }: Pick<HandoffMaterial, 'fields' | 'report'>) {
  return Buffer.from(canonicalJson({ fields, report }))
}

export async function event(
  client: PoolClient,
  handoff: string,
  kind: string,
  reason: string,
  actor: DeliveryActor,
  report?: string | null,
) {
  await client.query(
    'INSERT INTO work_handoff_events(handoff_id,kind,reason,actor,report_id) VALUES($1,$2,$3,$4,$5)',
    [handoff, kind, reason, actor, report ?? null],
  )
}
export class HandoffAccess {
  constructor(private readonly ctx: Context) {}
  async record(client: PoolClient, owner: TeamScope, id: string, lock = false) {
    const row = (
      await client.query<HandoffSummary>(
        'SELECT ' +
          columns +
          tables +
          ' WHERE w.id=$1 AND w.owner_id=$2 AND h.id::text=$3 FOR ' +
          (lock ? 'UPDATE' : 'SHARE') +
          ' OF h',
        [owner.workspace.id, owner.userId, id],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'handoff_not_found')
    return row
  }
  async requireReader(
    client: PoolClient,
    owner: TeamScope,
    h: HandoffSummary,
    employee: string | null,
  ) {
    if (employee === null) return
    if (employee !== h.employeeId && employee !== h.senderId)
      throw new HttpError(404, 'handoff_not_visible')
    const team = employee === h.employeeId ? h.targetTeam : h.sourceTeam
    if (h.projectId)
      await this.ctx.projectAssignments.requireMember(client, owner, h.projectId, employee, team)
    else if (
      !(
        await client.query(
          "SELECT 1 FROM team_employees WHERE id=$1 AND team_id=$2 AND status='active' FOR SHARE",
          [employee, team],
        )
      ).rowCount
    )
      throw new HttpError(404, 'handoff_not_visible')
  }
  async list(
    client: PoolClient,
    owner: TeamScope,
    task: string,
    team: string,
    employee: string | null,
  ) {
    const rows = (
      await client.query<HandoffSummary>(
        'SELECT ' +
          columns +
          tables +
          ` WHERE w.id=$1 AND w.owner_id=$2 AND
      ((h.source_task::text=$3 AND s.team_id::text=$4) OR (h.child_task::text=$3 AND a.team_id::text=$4))
      ORDER BY h.id`,
        [owner.workspace.id, owner.userId, task, team],
      )
    ).rows
    const result: HandoffSummary[] = []
    for (const h of rows) {
      if (employee !== null) {
        try {
          await this.requireReader(client, owner, h, employee)
        } catch (e) {
          if (e instanceof HttpError && e.status === 404) continue
          throw e
        }
      }
      result.push(h)
    }
    return result
  }
  async materials(
    client: PoolClient,
    owner: TeamScope,
    h: HandoffSummary,
    employee: string | null,
  ): Promise<HandoffMaterial[]> {
    await this.requireReader(client, owner, h, employee)
    if (h.senderId) {
      try {
        await this.requireReader(client, owner, h, h.senderId)
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) return []
        throw error
      }
    }
    const editions = (
      await client.query<
        HandoffMaterial & { sourceId: string | null; recordTypeId: string | null }
      >(
        `SELECT e.id,e.number,rv.id AS "recordVersionId",rv.version AS "recordVersion",rv.withdrawn,idx.source_id AS "sourceId",idx.record_type_id AS "recordTypeId",
       COALESCE((SELECT jsonb_object_agg(k,rv.fields->k) FROM unnest(e.field_names) k),'{}') AS fields,
       CASE WHEN r.id IS NOT NULL THEN jsonb_build_object('id',r.id,'version',r.version,'title',r.title,'body',CASE WHEN e.include_body THEN r.body END) END AS report
       FROM work_handoff_editions e LEFT JOIN business_source_facts f ON f.id=e.fact_id LEFT JOIN business_record_index idx ON idx.id=f.record_id LEFT JOIN business_record_versions rv ON rv.id=f.version_id
       LEFT JOIN work_report_versions r ON r.id=e.report_id WHERE e.handoff_id=$1 AND e.active ORDER BY e.number FOR SHARE OF e`,
        [h.id],
      )
    ).rows
    const result: HandoffMaterial[] = []
    for (const { sourceId, recordTypeId, ...edition } of editions) {
      if (h.senderId && recordTypeId) {
        try {
          await this.ctx.recordVisibility.require(
            client,
            owner,
            h.sourceTeam,
            h.senderId,
            recordTypeId,
            sourceId,
          )
        } catch (e) {
          if (e instanceof HttpError && e.status === 404) continue
          throw e
        }
      }
      if (h.senderId && edition.report) {
        const visible = await this.ctx.serial(
          'handoff-source-report-visible',
          client,
          owner,
          h.sourceTeam,
          h.sourceTask,
          h.senderId,
          edition.report.version,
        )
        if (visible !== true) continue
      }
      const refs = (
        await client.query<HandoffFile>(
          `SELECT f.edition_id AS "editionId",f.evidence_id AS id,f.record_version AS "recordVersionId",f.digest,e.title,e.bytes::int
         FROM work_handoff_files f JOIN business_evidence e ON e.id=f.evidence_id AND e.complete AND e.digest=f.digest
         WHERE f.edition_id=$1 AND f.active ORDER BY f.evidence_id FOR SHARE OF f`,
          [edition.id],
        )
      ).rows
      const files: HandoffFile[] = []
      for (const ref of refs) {
        try {
          await this.ctx.evidence.verifyReference(
            client,
            owner,
            h.sourceTeam,
            null,
            ref,
            h.senderId,
          )
          files.push(ref)
        } catch (e) {
          if (!(e instanceof HttpError && e.status === 404)) throw e
        }
      }
      result.push({ ...edition, files })
    }
    return result
  }
  async file(
    client: PoolClient,
    owner: TeamScope,
    h: HandoffSummary,
    employee: string | null,
    edition: string,
    id: string,
  ) {
    const source = await this.evidenceSource(client, owner, h, employee, edition, id)
    return {
      title: source.title,
      bytes: source.bytes,
      digest: source.digest,
      stream: await this.ctx.files.content.verifiedStream(source),
    }
  }
  private async evidenceSource(
    client: PoolClient,
    owner: TeamScope,
    h: HandoffSummary,
    employee: string | null,
    edition: string,
    id: string,
  ) {
    const selected = (await this.materials(client, owner, h, employee))
      .find((e) => e.id === edition)
      ?.files.find((f) => f.id === id)
    if (!selected) throw new HttpError(404, 'handoff_file_not_visible')
    return this.ctx.evidence.sourceIn(client, owner, h.sourceTeam, selected.id, h.senderId)
  }
  async verifyFile(
    client: PoolClient,
    owner: TeamScope,
    id: string,
    employee: string | null,
    ref: { id: string; recordVersionId: string; digest: string },
  ) {
    const h = await this.record(client, owner, id)
    const selected = (await this.materials(client, owner, h, employee))
      .flatMap((s) => s.files)
      .find(
        (f) =>
          f.id === ref.id && f.digest === ref.digest && f.recordVersionId === ref.recordVersionId,
      )
    if (!selected) return null
    const file = await this.ctx.evidence.verifyReference(
      client,
      owner,
      h.sourceTeam,
      null,
      ref,
      h.senderId,
    )
    return { ...file, shared: { handoffId: id, editionId: selected.editionId } }
  }
  async context(client: PoolClient, owner: TeamScope, id: string, employee: string) {
    const h = await this.record(client, owner, id)
    const material = await this.materials(client, owner, h, employee)
    const downloads: HandoffDownload[] = []
    let inlineBytes = 96 * 1024
    const editions = material.map((item) => {
      const contents = { fields: item.fields, report: item.report }
      const bytes = materialBytes(contents)
      const inline = bytes.length <= inlineBytes
      if (inline) inlineBytes -= bytes.length
      else
        downloads.push({
          kind: 'material',
          id: item.id,
          editionId: item.id,
          title: 'shared-material.json',
          digest: sha256(bytes),
          bytes: bytes.length,
        })
      for (const { id, editionId, title, bytes, digest } of item.files)
        downloads.push({ kind: 'evidence', id, editionId, title, bytes, digest })
      return {
        editionId: item.id,
        number: item.number,
        recordVersionId: item.recordVersionId,
        recordVersion: item.recordVersion,
        withdrawn: item.withdrawn,
        ...(inline ? contents : { materialFile: item.id }),
        files: item.files,
      }
    })
    const revision = (
      await client.query<{ reason: string }>(
        "SELECT reason FROM work_handoff_events WHERE handoff_id=$1 AND kind='return' ORDER BY id DESC LIMIT 1",
        [id],
      )
    ).rows[0]
    return {
      context: { id, editions, ...(revision ? { revisionRequest: revision.reason } : {}) },
      downloads,
    }
  }
  async download(
    client: PoolClient,
    owner: TeamScope,
    id: string,
    employee: string,
    file: HandoffDownload,
  ) {
    const source = await this.downloadSource(client, owner, id, employee, file)
    const stream = source.body
      ? Readable.from([source.body])
      : await this.ctx.files.content.verifiedStream(source)
    return { title: source.title, bytes: source.bytes, digest: source.digest, stream }
  }
  async downloadSource(
    client: PoolClient,
    owner: TeamScope,
    id: string,
    employee: string,
    file: HandoffDownload,
  ) {
    const h = await this.record(client, owner, id)
    if (h.employeeId !== employee) throw new HttpError(404, 'handoff_file_not_visible')
    if (file.kind === 'evidence') {
      const current = await this.evidenceSource(client, owner, h, employee, file.editionId, file.id)
      if (current.digest !== file.digest || current.bytes !== file.bytes)
        throw new HttpError(409, 'handoff_material_changed')
      return { ...current, body: undefined }
    }
    const edition = (await this.materials(client, owner, h, employee)).find(
      (e) => e.id === file.editionId && e.id === file.id,
    )
    if (!edition) throw new HttpError(404, 'handoff_edition_not_visible')
    const bytes = materialBytes(edition),
      digest = sha256(bytes)
    if (digest !== file.digest || bytes.length !== file.bytes)
      throw new HttpError(409, 'handoff_material_changed')
    return { id: file.id, title: file.title, digest, bytes: bytes.length, body: bytes }
  }
  /** Show the files issued on this turn that its recipient could still open today. */
  async visibleRunFiles(
    client: PoolClient,
    owner: TeamScope,
    id: string,
    employee: string,
    issued: HandoffDownload[],
  ) {
    let materials: HandoffMaterial[]
    try {
      const h = await this.record(client, owner, id)
      if (h.employeeId !== employee) return []
      materials = await this.materials(client, owner, h, employee)
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return []
      throw error
    }
    const editions = new Map(materials.map((m) => [m.id, m]))
    return issued.filter((file) => {
      const edition = editions.get(file.editionId)
      if (!edition) return false
      if (file.kind === 'evidence')
        return edition.files.some(
          (f) => f.id === file.id && f.digest === file.digest && f.bytes === file.bytes,
        )
      if (file.id !== edition.id) return false
      const bytes = materialBytes(edition)
      return file.bytes === bytes.length && file.digest === sha256(bytes)
    })
  }
  async missing(
    client: PoolClient,
    owner: TeamScope,
    id: string,
    task: string,
    employee: string,
    turn: string,
    edition: number,
    reason: string,
  ) {
    const h = await this.record(client, owner, id, true)
    if (h.childTask !== task || h.employeeId !== employee)
      throw new HttpError(403, 'handoff_turn_mismatch')
    const material = await this.materials(client, owner, h, employee)
    const newer = material.at(-1)
    await event(client, id, 'request-material', reason, { kind: 'employee', id: employee })
    if (newer && newer.number > edition) {
      await clearMaterialWait(client, owner, id)
      await resumeWithMaterial(client, owner, h, turn, newer.id)
      return 'new_material_available'
    }
    await requestMaterial(client, owner, h, reason, turn)
    return 'waiting_for_handoff_material'
  }
  async returned(
    client: PoolClient,
    owner: TeamScope,
    child: string,
    actor: DeliveryActor,
    cmd: DeliveryCommand,
    receipt: DeliveryReceipt,
  ) {
    const row = (
      await client.query<{
        id: string
        source: string
        settled_at: Date | null
        final_report_id: string | null
      }>(
        'SELECT id,source_task AS source,settled_at,final_report_id FROM work_handoffs WHERE child_task=$1',
        [child],
      )
    ).rows[0]
    if (!row) return
    if (cmd.action === 'submit' || cmd.action === 'take-over' || receipt.state === 'completed')
      await clearMaterialWait(client, owner, row.id)
    await event(
      client,
      row.id,
      cmd.action === 'review' ? cmd.decision : cmd.action,
      'reason' in cmd ? cmd.reason : '',
      actor,
      receipt.reportId,
    )
    if (row.final_report_id) {
      if (receipt.state === 'completed') await releaseSource(client, owner, row)
      else if (
        row.settled_at &&
        (cmd.action === 'withdraw-review' || cmd.action === 'request-revision')
      )
        await client.query('UPDATE work_handoffs SET settled_at=NULL WHERE id=$1', [row.id])
      return
    }
    const parent = (
      await client.query<{ state: string }>(
        'SELECT state FROM work_tasks WHERE id=$1 FOR NO KEY UPDATE',
        [row.source],
      )
    ).rows[0]!
    if (receipt.state === 'completed') await releaseSource(client, owner, row)
    else if (
      row.settled_at &&
      (cmd.action === 'withdraw-review' || cmd.action === 'request-revision') &&
      !['cancelled', 'completed'].includes(parent.state)
    ) {
      await client.query('UPDATE work_handoffs SET settled_at=NULL WHERE id=$1', [row.id])
      await holdSource(client, owner, row.source, parent.state)
    }
  }
  async cancelled(client: PoolClient, owner: TeamScope, id: string, reason: string) {
    const h = await this.record(client, owner, id, true)
    await clearMaterialWait(client, owner, id)
    if (!h.finalReportId)
      await client.query('SELECT id FROM work_tasks WHERE id=$1 FOR NO KEY UPDATE', [h.sourceTask])
    await event(client, h.id, 'cancel', reason, { kind: 'owner', id: owner.userId })
    await releaseSource(client, owner, { id: h.id, source: h.sourceTask })
  }
}
