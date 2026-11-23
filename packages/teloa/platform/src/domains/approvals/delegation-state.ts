import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'

/** One judgement per concrete approval. Overlapping mandates leave the decision with its owner. */
export async function queueDelegatedReview(c: PoolClient, approval: string) {
  const locked = await c.query<{
    operation_id: string
    digest: string
    owner_id: string
    workspace_id: string
  }>(
    `SELECT o.id AS operation_id,o.digest,a.owner_id,v.workspace_id FROM work_approvals a
     JOIN work_operations o ON o.id=a.operation_id JOIN executions e ON e.id=o.execution_id JOIN conversations v ON v.id=e.conversation_id
     WHERE a.id=$1 AND a.state='pending' AND a.expires_at>clock_timestamp()
       AND NOT EXISTS(SELECT 1 FROM delegated_tool_reviews j WHERE j.approval_id=a.id) FOR UPDATE OF a`,
    [approval],
  )
  const pending = locked.rows[0]
  if (!pending) return
  const matches = await c.query<{ rule_id: string }>(
    'SELECT rule_id FROM matching_approval_delegations WHERE operation_id=$1 LIMIT 2',
    [pending.operation_id],
  )
  if (matches.rowCount !== 1) return
  const conversation = randomUUID()
  await c.query(
    'INSERT INTO conversations(id,owner_id,workspace_id,is_side) VALUES($1,$2,$3,true)',
    [conversation, pending.owner_id, pending.workspace_id],
  )
  await c.query(
    'INSERT INTO delegated_tool_reviews(approval_id,rule_id,digest,conversation_id) VALUES($1,$2,$3,$4)',
    [approval, matches.rows[0]!.rule_id, pending.digest, conversation],
  )
  await c.query('UPDATE attention_entries SET resolved_at=clock_timestamp() WHERE id=$1', [
    approval,
  ])
}
