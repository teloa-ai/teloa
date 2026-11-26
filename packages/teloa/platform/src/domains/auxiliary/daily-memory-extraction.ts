import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { MemorySource } from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'

export async function requireDailyConsent(
  c: PoolClient,
  owner: TeamScope,
  grant: string,
  sources: MemorySource[],
) {
  const first = sources[0]
  if (
    first?.kind !== 'message' ||
    !sources.every((s) => s.kind === 'message' && s.conversationId === first.conversationId)
  )
    throw new HttpError(409, 'daily_memory_consent_changed')
  const result = await c.query(
    `SELECT g.grant_id FROM daily_memory_settings s
    JOIN daily_memory_choices g ON g.workspace_id=s.workspace_id
    JOIN daily_memory_candidates v ON v.id=g.conversation_id AND v.workspace_id=s.workspace_id
    WHERE s.workspace_id=$1 AND v.owner_id=$2 AND s.enabled AND g.conversation_id=$3 AND g.grant_id=$4
    FOR SHARE OF s,g`,
    [owner.workspace.id, owner.userId, first.conversationId, grant],
  )
  if (!result.rowCount) throw new HttpError(409, 'daily_memory_consent_changed')
}

/** Queue a bounded group of source messages, with the receipt and every consumed source in one transaction. */
export async function nextDailyMemory(ctx: Context, c: PoolClient) {
  const ownerRow = (
    await c.query<{
      workspace: string
      owner: string
    }>(`SELECT s.workspace_id AS workspace,w.owner_id AS owner
    FROM daily_memory_settings s JOIN workspaces w ON w.id=s.workspace_id
    JOIN workspace_model_settings m ON m.workspace_id=s.workspace_id
    WHERE s.enabled AND NOT w.background_paused
      AND coalesce(m.preferences->>'auxiliaryId',m.preferences->>'primaryId') IS NOT NULL
      AND EXISTS(SELECT 1 FROM daily_memory_choices g WHERE g.workspace_id=s.workspace_id AND g.pending_before IS NOT NULL)
    ORDER BY s.workspace_id LIMIT 1 FOR SHARE OF s SKIP LOCKED`)
  ).rows[0]
  if (!ownerRow) return
  const owner = { userId: ownerRow.owner, workspace: { id: ownerRow.workspace } }
  const choice = (
    await c.query<{ conversation: string; grant: string }>(
      `SELECT conversation_id AS conversation,grant_id AS grant FROM daily_memory_choices
      WHERE workspace_id=$1 AND pending_before IS NOT NULL ORDER BY pending_before,conversation_id
      LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [ownerRow.workspace],
    )
  ).rows[0]
  if (!choice) return
  // A transaction with an earlier allocated message number may commit later. Deduplicate actual message IDs.
  const { rows } = await c.query<{ id: string }>(
    `SELECT m.id FROM daily_memory_choices g
    JOIN daily_memory_candidates v ON v.id=g.conversation_id AND v.workspace_id=g.workspace_id
    JOIN conversation_messages m ON m.conversation_id=v.id
    WHERE v.owner_id=$1 AND g.workspace_id=$2 AND g.grant_id=$3 AND g.conversation_id=$4
      AND m.created_at>=g.selected_at AND m.created_at<=g.pending_before AND length(trim(m.body))>0
      AND NOT EXISTS(SELECT 1 FROM executions e WHERE e.id=m.execution_id AND e.task_id IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM daily_memory_job_messages used WHERE used.grant_id=g.grant_id AND used.message_id=m.id)
    ORDER BY m.sequence LIMIT 4`,
    [owner.userId, ownerRow.workspace, choice.grant, choice.conversation],
  )
  if (rows.length) {
    const ids = rows.map((r) => r.id)
    const subject = {
      scope: { kind: 'private' },
      contributorId: null,
      trigger: 'daily',
      grantId: choice.grant,
      sources: ids.map((messageId) => ({
        kind: 'message',
        conversationId: choice.conversation,
        messageId,
      })),
    }
    const job = await ctx.auxiliaryModels.submit(c, owner, 'memory', subject, randomUUID())
    await c.query(
      `INSERT INTO daily_memory_job_messages(grant_id,message_id,job_id)
      SELECT $1,id,$2 FROM unnest($3::uuid[]) sources(id)`,
      [choice.grant, job.id, ids],
    )
  }
  if (rows.length < 4)
    await c.query(
      'UPDATE daily_memory_choices SET pending_before=NULL WHERE workspace_id=$1 AND conversation_id=$2',
      [ownerRow.workspace, choice.conversation],
    )
}
