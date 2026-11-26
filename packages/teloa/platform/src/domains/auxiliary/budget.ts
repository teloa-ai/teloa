import type { PoolClient } from 'pg'
import { type ModelPrice, type ResourcePolicy } from '@teloa/protocol'
import {
  assessResources,
  applyAutomaticResources,
  estimatedInputTokens,
} from '../work-quotas/index.ts'
import { HttpError } from '../http/index.ts'
import { backgroundPaused } from '../background-control/index.ts'
import type { Sources } from './types.ts'

export async function reserveAuxiliary(
  c: PoolClient,
  workspace: string,
  sources: Sources,
  price: ModelPrice | null,
) {
  const input = estimatedInputTokens(sources.text)
  // User-initiated private chat has a usage record but no unattended-work quota.
  if (!sources.taskId && !sources.planId && !sources.scheduledPrivateMemory) return null
  if (await backgroundPaused(c, workspace)) throw new HttpError(409, 'background_paused')
  await c.query('INSERT INTO work_capacity(workspace_id)VALUES($1) ON CONFLICT DO NOTHING', [
    workspace,
  ])
  const total = (
    await c.query<{ resources: ResourcePolicy }>(
      'SELECT resources FROM work_capacity WHERE workspace_id=$1 FOR UPDATE',
      [workspace],
    )
  ).rows[0]!
  const scopes: { kind: 'workspace' | 'work' | 'plan'; id: string; resources: ResourcePolicy }[] = [
    { kind: 'workspace', id: workspace, resources: total.resources },
  ]
  if (sources.planId) {
    const plan = (
      await c.query<{ resources: ResourcePolicy }>(
        'SELECT resources FROM work_plan_budgets WHERE plan_id=$1 FOR NO KEY UPDATE',
        [sources.planId],
      )
    ).rows[0]
    if (!plan) throw new HttpError(409, 'plan_budget_unavailable')
    scopes.push({ kind: 'plan', id: sources.planId, resources: plan.resources })
  }
  if (sources.taskId) {
    const task = (
      await c.query<{ resources: ResourcePolicy }>(
        'SELECT resources FROM work_budgets WHERE task_id=$1 FOR NO KEY UPDATE',
        [sources.taskId],
      )
    ).rows[0]
    if (!task) throw new HttpError(409, 'task_budget_unavailable')
    scopes.push({ kind: 'work', id: sources.taskId, resources: task.resources })
  }
  const result = await assessResources(c, workspace, scopes, input, price)
  if ('reason' in result)
    throw new HttpError(409, 'model_quota_' + result.scope + '_' + result.reason)
  await applyAutomaticResources(c, workspace, null, result.updates)
  return result.reservation
}
