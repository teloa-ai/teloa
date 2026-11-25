import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { DecideRecordChange, RecordChangeCommand, RecordChangeReceipt } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import { requireTeam, requireFormalTeam, teamAcceptsWork, type TeamScope } from '../teams/index.ts'
import { recordToolTurn } from '../work-queue/index.ts'
import { currentBasis, detail, expire, listChanges, notifyReview, receipt } from './data.ts'

type Actor = { employeeId: string; taskId: string; turnId: string; grants: string[] }
export class RecordChanges {
  constructor(private readonly ctx: Context) {}
  private async lockTeam(client: PoolClient, owner: TeamScope, team: string) {
    await requireFormalTeam(client, owner, team)
    await teamAcceptsWork(client, team)
    await this.ctx.businessRecords.lockStream(client, team)
  }
  async employeeCommand(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    turnId: string,
    call: RecordChangeCommand,
  ): Promise<RecordChangeReceipt> {
    const stored = await recordToolTurn(client, owner.workspace.id, team, turnId, 'changes')
    const actor = { ...stored, turnId }
    await this.lockTeam(client, owner, team)
    const grants = await this.ctx.recordVisibility.localRecordReads(
      client,
      team,
      actor.employeeId,
      actor.grants,
    )
    const types = new Set(grants.map((g) => g.recordTypeId))
    if (!types.size) throw new HttpError(403, 'record_change_not_offered')
    if (call.kind === 'prepare') return this.prepare(client, owner, team, actor, types, call)
    const row = await detail(client, team, call.changeId, true)
    if (
      row.taskId !== actor.taskId ||
      row.employeeId !== actor.employeeId ||
      row.edits.some((line) => !types.has(line.recordTypeId))
    )
      throw new HttpError(404, 'record_change_not_found')
    if (row.revision !== call.revision || row.digest !== call.digest)
      throw new HttpError(409, 'record_change_revision_changed')
    const submitted = (
      await client.query('SELECT 1 FROM business_changes WHERE id=$1 AND submitted_revision=$2', [
        row.changeId,
        call.revision,
      ])
    ).rowCount
    if (submitted) return receipt({ ...row, state: 'submitted' })
    if (row.state === 'expired') return receipt(row)
    if (row.state !== 'draft') throw new HttpError(409, 'record_change_closed')
    if (!(await currentBasis(client, row.changeId, row.revision)))
      return receipt(await expire(client, owner, row))
    await client.query(
      "UPDATE business_changes SET state='submitted',submitted_revision=revision WHERE id=$1",
      [row.changeId],
    )
    const pending = { ...row, state: 'submitted' as const }
    await notifyReview(client, owner, pending)
    await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
    return receipt(pending)
  }
  private async prepare(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    actor: Actor,
    types: Set<string>,
    call: Extract<RecordChangeCommand, { kind: 'prepare' }>,
  ) {
    const signature = sha256(canonicalJson(call))
    await client.query(
      `INSERT INTO business_changes(id,team_id,task_id,employee_id,draft_key) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(task_id,employee_id,draft_key) DO NOTHING`,
      [randomUUID(), team, actor.taskId, actor.employeeId, call.key],
    )
    const draft = (
      await client.query<{ id: string; revision: number; state: string }>(
        `SELECT id,revision,state FROM business_changes
      WHERE team_id=$1 AND task_id=$2 AND employee_id=$3 AND draft_key=$4 FOR UPDATE`,
        [team, actor.taskId, actor.employeeId, call.key],
      )
    ).rows[0]!
    const revision = call.expectedRevision + 1
    const prior = (
      await client.query<{ digest: string; signature: string }>(
        `SELECT digest,signature FROM business_change_editions WHERE change_id=$1 AND revision=$2`,
        [draft.id, revision],
      )
    ).rows[0]
    if (prior) {
      if (prior.signature !== signature) throw new HttpError(409, 'record_change_revision_changed')
      const targets = (
        await client.query<{ record_type: string }>(
          'SELECT record_type FROM business_change_targets WHERE change_id=$1 AND revision=$2',
          [draft.id, revision],
        )
      ).rows
      if (targets.some((r) => !types.has(r.record_type)))
        throw new HttpError(404, 'record_change_not_found')
      return { changeId: draft.id, revision, digest: prior.digest, state: 'draft' as const }
    }
    if (draft.revision !== call.expectedRevision || draft.state !== 'draft')
      throw new HttpError(409, 'record_change_revision_changed')
    const edits = await this.ctx.businessRecords.previewLocalEdits(
      client,
      owner,
      team,
      types,
      call.edits,
      actor.employeeId,
    )
    const digest = sha256(
      canonicalJson({
        team,
        task: actor.taskId,
        employee: actor.employeeId,
        changeId: draft.id,
        revision,
        title: call.title,
        edits,
      }),
    )
    await client.query(
      'INSERT INTO business_change_editions(change_id,revision,turn_id,signature,digest,title,edits) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [draft.id, revision, actor.turnId, signature, digest, call.title, JSON.stringify(edits)],
    )
    for (const line of edits)
      await client.query(
        'INSERT INTO business_change_targets(change_id,revision,record_id,base_fact,record_type,definition_version) VALUES($1,$2,$3,$4,$5,$6)',
        [
          draft.id,
          revision,
          line.recordId,
          line.factId,
          line.recordTypeId,
          line.definitionVersionId,
        ],
      )
    if (!(await currentBasis(client, draft.id, revision)))
      throw new HttpError(409, 'record_change_basis_changed')
    await client.query('UPDATE business_changes SET revision=$2 WHERE id=$1', [draft.id, revision])
    await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
    return { changeId: draft.id, revision, digest, state: 'draft' as const }
  }
  async list(
    owner: TeamScope,
    team: string,
    task: string | null,
    before: string | null,
    fact: string | null,
    history: string | null,
  ) {
    return this.ctx.database.transaction(async (c) => {
      await requireTeam(c, owner, team)
      return listChanges(c, team, task, before, fact, history)
    })
  }
  async read(owner: TeamScope, team: string, id: string, edition: number | null) {
    return this.ctx.database.transaction(async (c) => {
      await requireTeam(c, owner, team)
      const selected = await detail(c, team, id, false, edition)
      if (
        selected.revision !== selected.currentRevision ||
        !['draft', 'submitted'].includes(selected.state) ||
        (await currentBasis(c, id, selected.revision, false))
      )
        return selected
      // Only a potentially stale current edition must serialize with team writes.
      await this.lockTeam(c, owner, team)
      const row = await detail(c, team, id, true, edition)
      if (row.revision === row.currentRevision && !(await currentBasis(c, id, row.revision)))
        return expire(c, owner, row)
      return row
    })
  }
  async decide(owner: TeamScope, team: string, id: string, input: DecideRecordChange) {
    return this.ctx.database.transaction(async (c) => {
      await this.lockTeam(c, owner, team)
      const row = await detail(c, team, id, true)
      const signature = sha256(canonicalJson(input))
      const previous = (
        await c.query<{ signature: string; receipt: RecordChangeReceipt }>(
          'SELECT signature,receipt FROM business_change_decisions WHERE change_id=$1 AND request_id=$2',
          [id, input.requestId],
        )
      ).rows[0]
      if (previous) {
        if (previous.signature !== signature)
          throw new HttpError(409, 'record_change_request_changed')
        return previous.receipt
      }
      if (row.revision !== input.revision || row.digest !== input.digest)
        throw new HttpError(409, 'record_change_revision_changed')
      let result: RecordChangeReceipt
      if (input.action === 'adopt') {
        if (row.state === 'expired') result = receipt(row)
        else if (row.state !== 'submitted') throw new HttpError(409, 'record_change_not_pending')
        else if (!(await currentBasis(c, id, row.revision)))
          result = receipt(await expire(c, owner, row))
        else {
          await c.query(
            "UPDATE business_changes SET state='adopted',decided_by=$2,decided_at=clock_timestamp() WHERE id=$1",
            [id, owner.userId],
          )
          const writes = await this.ctx.businessRecords.adoptLocalEdits(c, owner, team, id)
          await c.query('UPDATE business_changes SET results=$2 WHERE id=$1', [
            id,
            JSON.stringify(writes),
          ])
          result = receipt({ ...row, state: 'adopted' })
        }
      } else {
        if (row.state !== 'submitted' && row.state !== 'expired')
          throw new HttpError(409, 'record_change_not_pending')
        await c.query(
          "UPDATE business_changes SET state='rejected',decided_by=$2,decided_at=clock_timestamp() WHERE id=$1",
          [id, owner.userId],
        )
        result = receipt({ ...row, state: 'rejected' })
      }
      if (result.state !== 'expired')
        await c.query(
          "UPDATE attention_entries SET resolved_at=clock_timestamp() WHERE workspace_id=$1 AND source_kind='record-change' AND source_id=$2 AND resolved_at IS NULL",
          [owner.workspace.id, id],
        )
      await c.query(
        'INSERT INTO business_change_decisions(change_id,request_id,signature,receipt) VALUES($1,$2,$3,$4)',
        [id, input.requestId, signature, result],
      )
      await appendWorkbenchChange(c, owner.workspace.id, { kind: 'attentionChanged' })
      await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
      return result
    })
  }
  async factsChanged(c: PoolClient, owner: TeamScope, team: string, ids: string[]) {
    const matches = await c.query<{ id: string }>(
      `SELECT DISTINCT draft.id FROM business_changes draft
      JOIN business_change_targets b ON b.change_id=draft.id AND b.revision=draft.revision
      JOIN business_record_index r ON r.id=b.record_id
      WHERE draft.team_id=$1 AND draft.state IN ('draft','submitted') AND b.base_fact<>r.current_fact_id
        AND r.current_fact_id=ANY($2::uuid[]) ORDER BY draft.id`,
      [team, ids],
    )
    for (const row of matches.rows) await expire(c, owner, await detail(c, team, row.id, true))
  }
}
