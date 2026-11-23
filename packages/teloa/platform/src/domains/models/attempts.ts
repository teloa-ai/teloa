import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { canonicalJson, ControlError, sha256, type ModelAttempt } from '@teloa/protocol/node'

/** Node identity and the execution row are locked by the caller before applying its ordered event. */
export async function recordModelAttempt(c: PoolClient, execution: string, attempt: ModelAttempt) {
  const digest = sha256(canonicalJson(attempt))
  const existing = (
    await c.query<{
      id: string
      execution_id: string
      start_digest: string
      receipt: string | null
      retry_digest: string | null
      status: string
    }>(
      'SELECT id,execution_id,start_digest,receipt,retry_digest,status FROM agent_model_attempts WHERE execution_id=$1 AND node_receipt_id=$2',
      [execution, attempt.attemptId],
    )
  ).rows[0]
  if (attempt.phase === 'started') {
    if (existing) {
      if (existing.start_digest !== digest) throw new ControlError('model_attempt_conflict')
      return false
    }
    const added = await c.query(
      `INSERT INTO agent_model_attempts(id,execution_id,ordinal,provider,requested_model,issued_at,start_digest,node_receipt_id)
      SELECT $8,e.id,$3,$4,$5,$6,$7,$1 FROM executions e JOIN execution_commands m ON m.execution_id=e.id AND m.first_dispatch IS NOT NULL
      WHERE e.id=$2 AND m.payload ? 'modelBackoff' AND (e.task_id IS NULL OR EXISTS(SELECT 1 FROM work_turns u WHERE u.execution_id=e.id AND u.issued_at IS NOT NULL))
      AND $3=coalesce((SELECT max(a.ordinal) FROM agent_model_attempts a WHERE a.execution_id=e.id),0)+1 ON CONFLICT DO NOTHING`,
      [
        attempt.attemptId,
        execution,
        attempt.ordinal,
        attempt.provider,
        attempt.model,
        attempt.at,
        digest,
        randomUUID(),
      ],
    )
    if (!added.rowCount) throw new ControlError('model_attempt_not_admitted')
  } else {
    if (!existing) throw new ControlError('model_attempt_missing')
    const previous = attempt.phase === 'finished' ? existing.receipt : existing.retry_digest
    if (previous) {
      if (previous !== digest) throw new ControlError('model_attempt_receipt_conflict')
      return false
    }
    if (attempt.phase === 'finished')
      await c.query(
        'UPDATE agent_model_attempts SET finished_at=$2,status=$3,usage=$4,billed=$5,actual_model=$6,receipt=$7 WHERE id=$1',
        [
          existing.id,
          attempt.at,
          attempt.status,
          attempt.usage,
          attempt.billed ?? null,
          attempt.actualModel,
          digest,
        ],
      )
    else {
      if (!['rate-limited', 'service-unavailable'].includes(existing.status))
        throw new ControlError('model_attempt_cannot_retry')
      await c.query(
        "UPDATE agent_model_attempts SET retry_at=$2::timestamptz+$3::integer*interval '1 millisecond',retry_delay_ms=$3,retry_digest=$4 WHERE id=$1",
        [existing.id, attempt.at, attempt.delayMs, digest],
      )
    }
  }
  return true
}
