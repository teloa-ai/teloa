import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type {
  ApprovalDelegation,
  ApprovalDelegationDetail,
  CreateApprovalDelegation,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import {
  freshDigest,
  approvalForReviewDetails,
  lockOperation,
  queueDelegatedReview,
  workflowNotice,
} from '../approvals/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

const rules = `SELECT d.id,b.team_id AS "teamId",p.name AS employee,b.title AS action,
  av.version AS "actionVersion",b.source->>'application' AS application,app.version AS "applicationVersion",cap.basis,
  b.source->>'account' AS account,b.source->>'connection' AS connection,o.environment_id AS "environmentId",
  d.object_kind AS scope,d.object_id AS "objectId",CASE WHEN d.object_kind='source' THEN s.name ELSE r.external_key END AS "objectName",
  d.criteria,d.expires_at AS "expiresAt",d.revoked_at AS "revokedAt"
  FROM approval_delegations d JOIN work_operations o ON o.id=d.anchor JOIN work_action_calls b ON b.operation_id=o.id
  JOIN team_employees p ON p.id=b.employee_id JOIN team_versions av ON av.id=b.action_version JOIN team_versions app ON app.id=b.application_version
  JOIN reviewed_application_tools cap ON cap.id=d.assessment_id
  JOIN business_record_index r ON r.id=(b.source->>'recordId')::uuid JOIN business_sources s ON s.id=r.source_id`
export async function listRules(c: PoolClient, owner: TeamScope) {
  return (
    await c.query<ApprovalDelegation>(
      rules + ' WHERE d.workspace_id=$1 AND d.owner_id=$2 ORDER BY d.created_at DESC,d.id',
      [owner.workspace.id, owner.userId],
    )
  ).rows
}
async function rule(c: PoolClient, owner: TeamScope, id: string) {
  const found = (
    await c.query<ApprovalDelegation>(
      rules + ' WHERE d.id=$1 AND d.workspace_id=$2 AND d.owner_id=$3',
      [id, owner.workspace.id, owner.userId],
    )
  ).rows[0]
  if (!found) throw new HttpError(404, 'delegation_not_found')
  return found
}
async function operation(c: PoolClient, owner: TeamScope, id: string) {
  const entry = (
    await c.query<{ id: string }>(
      `SELECT e.id FROM work_approvals a JOIN work_operations o ON o.id=a.operation_id
    JOIN executions e ON e.id=o.execution_id JOIN conversations v ON v.id=e.conversation_id
    WHERE a.id::text=$1 AND a.owner_id=$2 AND v.workspace_id=$3`,
      [id, owner.userId, owner.workspace.id],
    )
  ).rows[0]
  if (!entry) throw new HttpError(404, 'approval_not_found')
  return lockOperation(c, entry.id)
}
export async function describe(
  c: PoolClient,
  owner: TeamScope,
  id: string,
): Promise<ApprovalDelegationDetail> {
  await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
  const op = await approvalForReviewDetails(c, owner, id)
  const assessed = (
    await c.query<{
      basis: string
      source_id: string
      source_name: string
      record_name: string
      app: string
      action: string
    }>(
      `SELECT cap.basis,b.source_id,s.name AS source_name,r.external_key AS record_name,app.version AS app,action.version AS action
    FROM delegable_operations b JOIN reviewed_application_tools cap ON cap.id=b.assessment_id
    JOIN business_record_index r ON r.id=b.record_id JOIN business_sources s ON s.id=b.source_id
    JOIN team_versions app ON app.id=b.application_version JOIN team_versions action ON action.id=b.action_version
    WHERE b.operation_id=$1`,
      [op.operationId],
    )
  ).rows[0]
  const review = (
    await c.query<NonNullable<ApprovalDelegationDetail['review']> & { ruleId: string }>(
      `SELECT j.rule_id AS "ruleId",j.state,j.reason,e.id AS "executionId"
    FROM delegated_tool_reviews j LEFT JOIN executions e ON e.conversation_id=j.conversation_id AND e.request_id=j.approval_id WHERE j.approval_id=$1`,
      [id],
    )
  ).rows[0]
  const matching =
    review?.ruleId ??
    (
      await c.query<{ rule_id: string }>(
        'SELECT rule_id FROM matching_approval_delegations WHERE operation_id=$1 ORDER BY rule_id LIMIT 1',
        [op.operationId],
      )
    ).rows[0]?.rule_id
  return {
    eligible:
      !!assessed &&
      op.authorized &&
      op.lookupAuthorized &&
      op.approval === 'pending' &&
      !op.expired,
    basis: assessed?.basis ?? null,
    sourceId: assessed?.source_id ?? null,
    sourceName: assessed?.source_name ?? null,
    recordName: assessed?.record_name ?? null,
    versions: assessed ? { application: assessed.app, action: assessed.action } : null,
    // A delegated decision precedes owner reconsideration. Revocation follows approval even if the clock moves back.
    decisions: (
      await c.query<ApprovalDelegationDetail['decisions'][number]>(
        `SELECT id,CASE WHEN delegated_rule IS NULL THEN 'owner' ELSE 'assistant' END AS by,decision,note,digest,created_at AS at
       FROM approval_decisions WHERE approval_id=$1 ORDER BY (delegated_rule IS NULL),(decision='revoked'),created_at,id`,
        [id],
      )
    ).rows,
    rule: matching ? await rule(c, owner, matching) : null,
    review: review
      ? { state: review.state, reason: review.reason, executionId: review.executionId }
      : null,
  }
}
export async function createRule(
  c: PoolClient,
  owner: TeamScope,
  approval: string,
  input: CreateApprovalDelegation,
) {
  const signature = sha256(canonicalJson({ approval, input }))
  // Scope changes and lost responses are both serialized for this deployment's sole owner.
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,144))', [owner.workspace.id])
  const prior = (
    await c.query<{ id: string; signature: string }>(
      'SELECT id,signature FROM approval_delegations WHERE workspace_id=$1 AND request_id=$2',
      [owner.workspace.id, input.requestId],
    )
  ).rows[0]
  if (prior) {
    if (prior.signature !== signature) throw new HttpError(409, 'delegation_request_changed')
    return rule(c, owner, prior.id)
  }
  const op = await operation(c, owner, approval)
  if (op.digest !== input.digest || freshDigest(op) !== input.digest)
    throw new HttpError(409, 'approval_scope_changed')
  const assessment = (
    await c.query<{ assessment_id: string; record_id: string; source_id: string }>(
      `SELECT b.assessment_id,b.record_id,b.source_id
    FROM delegable_operations b JOIN reviewed_application_tools cap ON cap.id=b.assessment_id WHERE b.operation_id=$1 FOR SHARE OF cap`,
      [op.operationId],
    )
  ).rows[0]
  if (!assessment || !op.authorized || !op.lookupAuthorized)
    throw new HttpError(403, 'owner_approval_required')
  if (op.approval !== 'pending' || op.expired)
    throw new HttpError(409, 'approval_no_longer_pending')
  if (Date.parse(input.expiresAt) <= Date.now()) throw new HttpError(422, 'delegation_expired')
  if (
    (
      await c.query(
        `SELECT 1 FROM approval_delegation_targets WHERE operation_id=$1 AND
        (object_id=CASE WHEN object_kind='record' THEN record_id ELSE source_id END OR ($2='source' AND source_id=rule_source))`,
        [op.operationId, input.scope],
      )
    ).rowCount
  )
    throw new HttpError(409, 'delegation_already_exists')
  const id = randomUUID(),
    object = input.scope === 'record' ? assessment.record_id : assessment.source_id
  await c.query(
    `INSERT INTO approval_delegations(id,owner_id,workspace_id,anchor,assessment_id,object_kind,object_id,criteria,expires_at,request_id,signature)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      id,
      owner.userId,
      owner.workspace.id,
      op.operationId,
      assessment.assessment_id,
      input.scope,
      object,
      input.criteria,
      input.expiresAt,
      input.requestId,
      signature,
    ],
  )
  await queueDelegatedReview(c, approval)
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'attentionChanged' })
  return rule(c, owner, id)
}
export async function revokeRule(c: PoolClient, owner: TeamScope, id: string) {
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,144))', [owner.workspace.id])
  const changed = await c.query(
    `UPDATE approval_delegations SET revoked_at=coalesce(revoked_at,clock_timestamp())
    WHERE id::text=$1 AND workspace_id=$2 AND owner_id=$3 RETURNING id`,
    [id, owner.workspace.id, owner.userId],
  )
  if (!changed.rowCount) throw new HttpError(404, 'delegation_not_found')
  const active = await c.query<{ execution_id: string }>(
    `SELECT o.execution_id FROM delegated_tool_reviews j JOIN work_approvals a ON a.id=j.approval_id
    JOIN work_operations o ON o.id=a.operation_id WHERE j.rule_id=$1 AND o.state IN ('waiting','ready')`,
    [id],
  )
  for (const row of active.rows) await workflowNotice(c, row.execution_id, 'refresh')
  // Each affected approval notifies the workbench when its pending or decided state actually changes.
  return rule(c, owner, id)
}
