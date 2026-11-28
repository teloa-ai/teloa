import type { PoolClient } from 'pg'
import type {
  AssignmentSummary,
  DeliveryActor,
  DeliveryCommand,
  DeliveryReceipt,
  ReportHeader,
  TeamResource,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { taskCommandInputJson } from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import { ReportStore } from './store.ts'
import { queueTurn, retireTurns } from '../work-queue/index.ts'

import { acceptFollowUp, validateResolutions } from './follow-ups.ts'
import { recordWorkRound } from '../work-rounds/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
type Author = { kind: 'owner' | 'employee'; id: string } | { kind: 'assistant'; id: null }
const receipt = (
  task: AssignmentSummary,
  state: AssignmentSummary['state'],
  version = 0,
  reportId: string | null = null,
): DeliveryReceipt => ({ taskId: task.taskId, state, version, reportId })

/** The authenticated web owner or the employee bound to the execution enters here. A report never grants its author permission to review. */
export class WorkDeliveries extends ReportStore {
  async apply(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    taskId: string,
    actor: Author,
    input: DeliveryCommand,
  ) {
    const audience = actor.kind === 'employee' ? actor.id : null
    const task = await this.task(client, owner, team, taskId, audience, true)
    const digest = sha256(taskCommandInputJson('delivery', actor, taskId, input))
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,104))', [
      team + ':' + input.requestId,
    ])
    const previous = (
      await client.query<{ input_digest: string; receipt: DeliveryReceipt }>(
        'SELECT input_digest,receipt FROM work_delivery_requests WHERE team_id=$1 AND request_id=$2',
        [team, input.requestId],
      )
    ).rows[0]
    if (previous) {
      if (previous.input_digest !== digest) throw new HttpError(409, 'delivery_request_changed')
      return previous.receipt
    }
    if (
      (await client.query('SELECT 1 FROM work_handoff_holds WHERE source_task=$1', [taskId]))
        .rowCount
    )
      throw new HttpError(409, 'handoff_results_pending')
    const latest = await this.latest(client, taskId)
    const result = await this.change(client, owner, task, actor, input, latest)
    await client.query('UPDATE work_tasks SET state=$2 WHERE id=$1', [taskId, result.state])
    if (input.action === 'take-over') await retireTurns(client, taskId, null, 'owner_took_over')
    else if (input.action === 'review-myself')
      await retireTurns(client, taskId, 'review', 'reviewer_changed')
    else if (
      (input.action === 'submit' || input.action === 'withdraw-review') &&
      result.state === 'awaiting-review' &&
      task.reviewer.kind === 'employee' &&
      result.reportId
    ) {
      await queueTurn(client, {
        workspace: owner.workspace.id,
        team,
        task: taskId,
        employee: task.reviewer.employeeId,
        purpose: 'review',
        version: result.version,
        reportId: result.reportId,
        origin: input.requestId,
      })
    } else if (
      !task.ownerHandles &&
      (input.action === 'request-revision' ||
        (input.action === 'review' && input.decision === 'return'))
    ) {
      await queueTurn(client, {
        workspace: owner.workspace.id,
        team,
        task: taskId,
        employee: task.employeeId,
        purpose: 'submit',
        version: result.version,
        origin: input.requestId,
      })
    }
    await client.query(
      'INSERT INTO work_delivery_requests(team_id,request_id,task_id,command,actor,input_digest,receipt,note)VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [
        team,
        input.requestId,
        taskId,
        input.action,
        actor,
        digest,
        result,
        'reason' in input ? input.reason : null,
      ],
    )
    if (task.brief?.kind === 'handoff')
      await this.ctx.handoffAccess.returned(client, owner, taskId, actor, input, result)
    await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
    return result
  }
  private async change(
    client: PoolClient,
    owner: TeamScope,
    task: AssignmentSummary,
    actor: Author,
    input: DeliveryCommand,
    latest: ReportHeader | undefined,
  ) {
    if (task.state === 'cancelled') throw new HttpError(409, 'task_cancelled')
    if (input.action === 'submit') {
      if (
        task.ownerHandles
          ? actor.kind !== 'owner'
          : task.employeeId === null
            ? actor.kind !== 'assistant'
            : actor.kind !== 'employee' || actor.id !== task.employeeId
      )
        throw new HttpError(403, 'work_handler_required')
      if (
        input.expectedVersion !== (latest?.version ?? 0) ||
        ['paused', 'awaiting-review', 'completed'].includes(task.state)
      )
        throw new HttpError(409, 'report_version_changed')
      await this.verify(
        client,
        owner,
        task,
        actor.kind === 'employee' ? actor.id : null,
        input.report,
      )
      await validateResolutions(client, task, input.report)
      const version = input.expectedVersion + 1,
        reportId = await this.save(client, task, version, actor, input.report)
      if (task.reviewer.kind === 'direct' && task.brief?.kind === 'external')
        return this.decide(
          client,
          owner,
          task,
          { id: reportId, version },
          'accept',
          { kind: 'direct', id: null },
          'caller_direct_delivery',
        )
      if (task.reviewer.kind === 'automatic') {
        const row = (
          await client.query<{ definition: TeamResource }>(
            'SELECT definition FROM team_versions WHERE id=$1',
            [task.templateVersionId],
          )
        ).rows[0]
        const rule =
          row?.definition.kind === 'task-template'
            ? row.definition.definition.verification
            : undefined
        if (
          rule &&
          (!rule.sourceVersion || 'recordVersionId' in input.report.basis) &&
          input.report.evidence.length >= (rule.minimumEvidence ?? 0)
        ) {
          const basis = canonicalJson({
            templateVersionId: task.templateVersionId,
            checks: rule,
            ...('recordVersionId' in input.report.basis
              ? { recordVersionId: input.report.basis.recordVersionId }
              : input.report.basis),
            evidenceIds: input.report.evidence.map((e) => e.id),
          })
          return this.decide(
            client,
            owner,
            task,
            { id: reportId, version },
            'accept',
            { kind: 'automatic', id: null },
            basis,
          )
        }
      }
      await this.attention(client, owner, task, reportId, task.reviewer.kind !== 'employee')
      return receipt(task, 'awaiting-review', version, reportId)
    }
    if (input.action === 'review') {
      const allowed =
        task.reviewer.kind === 'owner'
          ? actor.kind === 'owner'
          : task.reviewer.kind === 'employee' &&
            actor.kind === 'employee' &&
            actor.id === task.reviewer.employeeId
      if (!allowed) throw new HttpError(403, 'designated_reviewer_required')
      if (
        !latest ||
        latest.id !== input.reportId ||
        latest.version !== input.version ||
        latest.status !== 'submitted' ||
        task.state !== 'awaiting-review'
      )
        throw new HttpError(409, 'review_version_changed')
      await this.detail(
        client,
        owner,
        task,
        actor.kind === 'employee' ? actor.id : null,
        latest.version,
      )
      if (input.decision === 'refer') {
        if (actor.kind !== 'employee') throw new HttpError(403, 'designated_employee_required')
        await client.query(
          'UPDATE work_assignments SET reviewer=\'{"kind":"owner"}\' WHERE task_id=$1',
          [task.taskId],
        )
        await client.query(
          "INSERT INTO work_report_decisions(report_id,decision,actor,reason)VALUES($1,'refer',$2,$3)",
          [latest.id, actor, input.reason],
        )
        await this.attention(client, owner, task, latest.id, true)
        return receipt(task, 'awaiting-review', latest.version, latest.id)
      }
      return this.decide(client, owner, task, latest, input.decision, actor, input.reason)
    }
    if (actor.kind !== 'owner') throw new HttpError(403, 'owner_required')
    if (input.action === 'request-revision' || input.action === 'withdraw-review') {
      if (
        !latest ||
        latest.id !== input.reportId ||
        latest.version !== input.version ||
        latest.status !== 'accepted' ||
        (task.state !== 'completed' && !(task.parentTaskId && task.state === 'waiting'))
      )
        throw new HttpError(409, 'review_version_changed')
      if (input.action === 'request-revision')
        return receipt(task, 'running', latest.version, latest.id)
      const preceding = (
        await client.query<{ actor: DeliveryActor }>(
          'SELECT actor FROM work_report_decisions WHERE report_id=$1 ORDER BY id DESC LIMIT 1',
          [latest.id],
        )
      ).rows[0]
      if (preceding?.actor.kind !== 'employee')
        throw new HttpError(409, 'employee_acceptance_required')
      await client.query("UPDATE work_report_versions SET status='submitted' WHERE id=$1", [
        latest.id,
      ])
      await client.query(
        "INSERT INTO work_report_decisions(report_id,decision,actor,reason)VALUES($1,'withdraw-review',$2,$3)",
        [latest.id, actor, input.reason],
      )
      if (task.parentTaskId)
        await client.query(
          "INSERT INTO work_gap_decisions(gap_id,decision,report_id,actor,reason) SELECT id,'reopened',$1,$2,$3 FROM work_current_gaps WHERE child_task=$4 AND accepted_report=$1 AND decision='verified'",
          [latest.id, actor, input.reason, task.taskId],
        )
      await recordWorkRound(client, task.parentTaskId ?? task.taskId)
      return receipt(task, 'awaiting-review', latest.version, latest.id)
    }
    if (task.state === 'completed') throw new HttpError(409, 'task_completed')
    if (input.action === 'review-myself') {
      await client.query(
        `UPDATE work_assignments SET reviewer='{"kind":"owner"}' WHERE task_id=$1`,
        [task.taskId],
      )
      if (latest?.status === 'submitted') await this.attention(client, owner, task, latest.id, true)
      return receipt(task, task.state, latest?.version, latest?.id)
    }
    await client.query(
      `UPDATE work_assignments SET owner_handles=true,reviewer='{"kind":"owner"}' WHERE task_id=$1`,
      [task.taskId],
    )
    if (latest?.status === 'submitted') await this.attention(client, owner, task, latest.id, true)
    return receipt(
      task,
      task.state === 'pending' || task.state === 'blocked' ? 'running' : task.state,
      latest?.version,
      latest?.id,
    )
  }
  private async decide(
    client: PoolClient,
    owner: TeamScope,
    task: AssignmentSummary,
    selected: { id: string; version: number },
    choice: 'accept' | 'return',
    actor: DeliveryActor,
    reason: string,
  ) {
    await client.query(
      'INSERT INTO work_report_decisions(report_id,decision,actor,reason)VALUES($1,$2,$3,$4)',
      [selected.id, choice, actor, reason],
    )
    await client.query('UPDATE work_report_versions SET status=$2 WHERE id=$1', [
      selected.id,
      choice === 'accept' ? 'accepted' : 'returned',
    ])
    await this.attention(client, owner, task, selected.id, false)
    return receipt(
      task,
      choice === 'accept'
        ? await acceptFollowUp(this.ctx, client, owner, task, selected, actor, reason)
        : 'running',
      selected.version,
      selected.id,
    )
  }
}
