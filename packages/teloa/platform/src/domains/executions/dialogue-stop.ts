import type { ConversationStopReceipt } from '@teloa/protocol'
import type { PoolClient } from 'pg'
import { requireConversation } from '../conversations/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'

export async function requestDialogueStop(
  client: PoolClient,
  owner: { userId: string; workspace: { id: string } },
  conversation: string,
  execution: string,
): Promise<ConversationStopReceipt & { nodeId: string }> {
  await requireConversation(client, owner, conversation)
  const row = (
    await client.query<{
      node_id: string
      state: string
      stop_command_id: string | null
      first_dispatch: Date | null
    }>(
      `SELECT e.node_id,e.state,e.stop_command_id,c.first_dispatch FROM executions e
     JOIN execution_commands c ON c.execution_id=e.id AND c.payload->'action'->>'kind' IN ('start','startWithFile','employeeDialogue')
     WHERE e.id::text=$1 AND e.conversation_id=$2 AND e.task_id IS NULL FOR UPDATE OF e`,
      [execution, conversation],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'execution_not_found')
  if (!row.stop_command_id && !['completed', 'failed', 'cancelled'].includes(row.state)) {
    // The dispatcher locks this same execution before marking its first delivery.
    const state = row.first_dispatch ? row.state : 'cancelled'
    const result = await client.query<{ id: string }>(
      `UPDATE executions SET stop_command_id=gen_random_uuid(),stop_requested_at=clock_timestamp(),
         stop_next_check=clock_timestamp()+interval '3 seconds',state=$2 WHERE id=$1 RETURNING stop_command_id AS id`,
      [execution, state],
    )
    row.stop_command_id = result.rows[0]!.id
    row.state = state
    await appendWorkbenchChange(client, owner.workspace.id, {
      kind: 'executionChanged',
      conversationId: conversation,
      executionId: execution,
      state,
    })
  }
  return {
    executionId: execution,
    nodeId: row.node_id,
    state: row.state,
    commandId: row.stop_command_id,
  }
}
