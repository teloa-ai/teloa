import type { PoolClient } from 'pg'
import { isDeepStrictEqual } from 'node:util'
import type {
  CapabilityObservation,
  FixedMaterialRef,
  ProjectReceiptRef,
  ToolActivity,
} from '@teloa/protocol'
import { ControlError } from '@teloa/protocol/node'

/** Caller holds the execution lock and has verified the Node binding and contiguous event sequence. */
export async function recordToolActivity(db: PoolClient, execution: string, call: ToolActivity) {
  const prior = (
    await db.query<{
      group_start: number
      parent_position: number | null
      tool_name: string
      category: ToolActivity['category']
      state: ToolActivity['state']
      saved_material: FixedMaterialRef | null
      project_receipt: ProjectReceiptRef | null
      capability_observation: CapabilityObservation | null
    }>(
      'SELECT group_start,parent_position,tool_name,category,state,capability_observation,saved_material,project_receipt FROM conversation_tool_calls WHERE execution_id=$1 AND position=$2',
      [execution, call.id],
    )
  ).rows[0]
  if (prior) {
    if (
      prior.group_start !== call.group ||
      prior.parent_position !== (call.parent ?? null) ||
      prior.tool_name !== call.name ||
      prior.category !== call.category
    )
      throw new ControlError('tool_activity_identity_changed')
    if (
      call.state === 'succeeded' &&
      prior.state === call.state &&
      !isDeepStrictEqual(prior.capability_observation, call.capabilities ?? null)
    )
      throw new ControlError('conflicting_capability_observation')
    if (
      call.state === 'succeeded' &&
      prior.state === call.state &&
      !isDeepStrictEqual(prior.saved_material, call.savedMaterial ?? null)
    )
      throw new ControlError('conflicting_saved_material')
    if (
      call.state === 'succeeded' &&
      prior.state === call.state &&
      !isDeepStrictEqual(prior.project_receipt, call.projectReceipt ?? null)
    )
      throw new ControlError('conflicting_project_receipt')
    if (call.state === 'started' || call.state === prior.state || prior.state === 'unconfirmed')
      return false
    const state = prior.state === 'started' ? call.state : 'unconfirmed'
    await db.query(
      'UPDATE conversation_tool_calls SET state=$3,capability_observation=$4,saved_material=$5,project_receipt=$6 WHERE execution_id=$1 AND position=$2',
      [
        execution,
        call.id,
        state,
        state === 'succeeded' ? (call.capabilities ?? null) : null,
        state === 'succeeded' ? (call.savedMaterial ?? null) : null,
        state === 'succeeded' ? (call.projectReceipt ?? null) : null,
      ],
    )
    return true
  }
  if (call.state !== 'started') throw new ControlError('tool_activity_start_required')
  const inserted = await db.query(
    `INSERT INTO conversation_tool_calls(execution_id,position,group_start,parent_position,tool_name,category,state)
     SELECT $1,$2,$3,$4,$5,$6,'started'
     WHERE $2::int=1+coalesce((SELECT max(position) FROM conversation_tool_calls WHERE execution_id=$1),0)
       AND ($2=$3 OR EXISTS(SELECT 1 FROM conversation_tool_calls WHERE execution_id=$1 AND position=$3 AND group_start=$3 AND parent_position IS NULL))
       AND ($4::int IS NULL OR EXISTS(SELECT 1 FROM conversation_tool_calls WHERE execution_id=$1 AND position=$4 AND group_start=$3))`,
    [execution, call.id, call.group, call.parent ?? null, call.name, call.category],
  )
  if (!inserted.rowCount) throw new ControlError('invalid_tool_activity_group')
  return true
}
