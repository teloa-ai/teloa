import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  AssignmentSummary,
  DecideEmployeeHandoff,
  EmployeeHandoffRequest,
  HandoffRuleOffer,
} from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { dispatch, selectEdition } from './commands.ts'
import { holdSource, restoreSource } from './hold.ts'
import { matchingRules, ruleOffer, withinSharing } from './rule-matching.ts'
import { once } from './requests.ts'

type Brief = Pick<HandoffRuleOffer, 'title' | 'goal' | 'criteria' | 'recipient'>
type Intent = {
  turn_id: string
  source_task: string
  sender: string
  proposal: EmployeeHandoffRequest
  brief: Brief
  reviewer: 'sender' | 'recipient'
  reason: string
  status: 'pending' | 'assigned' | 'declined' | 'taken-over' | 'cancelled'
  handoff_id: string | null
  team: string
  decision_reason: string | null
}

export class HandoffDelegation {
  constructor(private readonly ctx: Context) {}
  async offers(c: PoolClient, task: AssignmentSummary, employee: string) {
    return (await matchingRules(c, task, employee)).map(ruleOffer)
  }
  async propose(
    c: PoolClient,
    owner: TeamScope,
    task: AssignmentSummary,
    turn: string,
    issued: HandoffRuleOffer[],
    proposal: EmployeeHandoffRequest,
  ) {
    if (task.taskId !== proposal.taskId || task.ownerHandles)
      throw new HttpError(403, 'handoff_turn_mismatch')
    const prior = await c.query(
      'SELECT status FROM work_handoff_intents WHERE turn_id=$1 AND source_task=$2',
      [turn, task.taskId],
    )
    if (prior.rowCount) return
    if (!task.employeeId) throw new HttpError(403, 'handoff_turn_mismatch')
    const target = proposal.target
    let brief: Brief,
      reviewer: 'sender' | 'recipient' = 'sender',
      employee: string | null = null,
      reason = 'outside_rule'
    if (target.kind === 'rule') {
      const offer = issued.find(
        (item) => item.key === target.key && item.revision === target.revision,
      )
      if (!offer) throw new HttpError(403, 'handoff_rule_not_offered')
      brief = {
        title: offer.title,
        goal: offer.goal,
        criteria: offer.criteria,
        recipient: offer.recipient,
      }
      const current = (await matchingRules(c, task, task.employeeId)).find(
        (row) => row.definition.key === target.key && row.revision === target.revision,
      )
      reason = 'rule_changed'
      if (current) {
        reviewer = current.definition.reviewer
        if (!withinSharing(proposal.share, current.definition.sharing))
          reason = 'sharing_exceeds_rule'
        else if (proposal.share.factId && proposal.share.factId !== task.factId)
          reason = 'different_source_version'
        else {
          const candidates = await this.ctx.teamHandoffRules.candidates(
            c,
            owner,
            task.teamId,
            current.definition,
          )
          employee =
            candidates.find((item) => item.id === current.employeeId && item.active)?.id ?? null
          reason = employee ? 'rule_matched' : 'recipient_unavailable'
        }
      }
    } else {
      brief = {
        title: target.title,
        goal: target.goal,
        criteria: target.criteria,
        recipient: target.recipient,
      }
    }
    // Check the sender's live access even for a proposal awaiting a human decision.
    await selectEdition(this.ctx, c, owner, task, proposal.share, task.employeeId)
    let handoff: string | null = null
    if (employee) {
      await c.query('SAVEPOINT try_rule_handoff')
      try {
        const created = await dispatch(
          this.ctx,
          c,
          owner,
          task,
          {
            ...brief,
            projectId: task.brief?.projectId ?? null,
            employeeId: employee,
            share: proposal.share,
          },
          task.employeeId,
          reviewer,
        )
        handoff = created.id
      } catch (error) {
        if (!(error instanceof HttpError) || ![404, 409, 422, 429].includes(error.status))
          throw error
        await c.query('ROLLBACK TO SAVEPOINT try_rule_handoff')
        reason = error.message
      }
      await c.query('RELEASE SAVEPOINT try_rule_handoff')
    }
    await c.query(
      `INSERT INTO work_handoff_intents(turn_id,source_task,workspace_id,sender,proposal,brief,reviewer,reason,status,handoff_id,decided_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,CASE WHEN $10::uuid IS NOT NULL THEN clock_timestamp() END)`,
      [
        turn,
        task.taskId,
        owner.workspace.id,
        task.employeeId,
        proposal,
        brief,
        reviewer,
        reason,
        handoff ? 'assigned' : 'pending',
        handoff,
      ],
    )
    await holdSource(c, owner, task.taskId, task.state)
    await c.query(
      'UPDATE work_handoff_holds SET resume_turn=COALESCE(resume_turn,$2) WHERE source_task=$1',
      [task.taskId, turn],
    )
    if (!handoff) {
      await c.query(
        `INSERT INTO attention_entries(id,owner_id,workspace_id,source_kind,source_id,category,title) VALUES($1,$2,$3,'employee-handoff',$4,'employee-handoff',$5)
        ON CONFLICT(workspace_id,source_kind,source_id) DO NOTHING`,
        [randomUUID(), owner.userId, owner.workspace.id, turn, brief.title],
      )
      await appendWorkbenchChange(c, owner.workspace.id, { kind: 'attentionChanged' })
    }
  }
  async load(c: PoolClient, owner: TeamScope, id: string, lock = false) {
    const row = (
      await c.query<Intent>(
        `SELECT i.*,a.team_id AS team FROM work_handoff_intents i JOIN work_assignments a ON a.task_id=i.source_task
      JOIN workspaces w ON w.id=i.workspace_id WHERE i.turn_id::text=$1 AND w.id=$2 AND w.owner_id=$3` +
          (lock ? ' FOR UPDATE OF i' : ''),
        [id, owner.workspace.id, owner.userId],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'handoff_proposal_missing')
    return row
  }
  async decide(c: PoolClient, owner: TeamScope, id: string, input: DecideEmployeeHandoff) {
    return once(c, owner, input.requestId, { id, handoffDecision: input }, async () => {
      const initial = await this.load(c, owner, id)
      const source = await this.ctx.workDeliveries.task(
        c,
        owner,
        initial.team,
        initial.source_task,
        null,
        true,
      )
      const item = await this.load(c, owner, id, true)
      if (item.status !== 'pending' || ['completed', 'cancelled', 'paused'].includes(source.state))
        throw new HttpError(409, 'handoff_proposal_closed')
      const decision = input.decision
      let handoff: string | null = null
      if (decision.kind === 'assign') {
        if (source.ownerHandles || source.employeeId !== item.sender)
          throw new HttpError(409, 'handoff_sender_changed')
        await this.ctx.workDeliveries.task(c, owner, item.team, item.source_task, item.sender)
        await this.ctx.teamAccess.employeeAccounts(c, owner, item.team, item.sender)
        const created = await dispatch(
          this.ctx,
          c,
          owner,
          source,
          {
            ...item.brief,
            projectId: source.brief?.projectId ?? null,
            employeeId: decision.employeeId,
            share: item.proposal.share,
          },
          item.sender,
          item.reviewer,
        )
        handoff = created.id
      }
      const status = handoff
        ? 'assigned'
        : decision.kind === 'take-over'
          ? 'taken-over'
          : 'declined'
      await c.query(
        'UPDATE work_handoff_intents SET status=$2,handoff_id=$3,decided_at=clock_timestamp(),decision_reason=$4 WHERE turn_id=$1',
        [id, status, handoff, input.reason],
      )
      await closeAttention(c, owner, id)
      if (!handoff) {
        if (decision.kind === 'take-over')
          await c.query(
            'UPDATE work_handoff_holds SET resume_turn=NULL WHERE source_task=$1 AND resume_turn=$2',
            [source.taskId, id],
          )
        await restoreSource(c, owner, source.taskId)
        if (decision.kind === 'take-over')
          await this.ctx.workDeliveries.apply(
            c,
            owner,
            source.teamId,
            source.taskId,
            { kind: 'owner', id: owner.userId },
            { action: 'take-over', requestId: input.requestId },
          )
      }
      return { id, status, handoff }
    })
  }
  async cancel(c: PoolClient, owner: TeamScope, task: string) {
    const rows = (
      await c.query<{ turn_id: string }>(
        "UPDATE work_handoff_intents SET status='cancelled',decided_at=clock_timestamp() WHERE source_task=$1 AND workspace_id=$2 AND status='pending' RETURNING turn_id",
        [task, owner.workspace.id],
      )
    ).rows
    for (const row of rows) await closeAttention(c, owner, row.turn_id)
    if (rows.length) await restoreSource(c, owner, task)
  }
}
async function closeAttention(c: PoolClient, owner: TeamScope, turn: string) {
  await c.query(
    "UPDATE attention_entries SET resolved_at=clock_timestamp() WHERE workspace_id=$1 AND source_kind='employee-handoff' AND source_id=$2 AND resolved_at IS NULL",
    [owner.workspace.id, turn],
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'attentionChanged' })
}
