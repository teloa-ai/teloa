import type { PoolClient } from 'pg'
import {
  unlimitedResources,
  type MeterReason,
  type ModelPrice,
  type QuotaScope,
  type ResourcePolicy,
} from '@teloa/protocol'
import { estimatedCharge, readBalance, type ResourceReservation } from './metering.ts'

export interface PolicyScope {
  kind: QuotaScope
  id: string
  resources: ResourcePolicy
}
type Blocked = { scope: QuotaScope; reason: MeterReason; temporary?: boolean }
type Update = { scope: PolicyScope; previous: ResourcePolicy; next: ResourcePolicy }
type Assessment = { reservation: ResourceReservation; updates: Update[] } | Blocked
const maxDuration = 600_000,
  ordinaryOutput = 4096
export function estimatedInputTokens(prompt: string) {
  return Math.max(1, Math.ceil(Buffer.byteLength(prompt) / 3))
}

/** The caller holds each applicable policy row until the slot commits. Released and settled turns reuse the same accounting view. */
export async function assessResources(
  client: PoolClient,
  workspace: string,
  scopes: PolicyScope[],
  input: number,
  price: ModelPrice | null,
): Promise<Assessment> {
  let output = ordinaryOutput,
    duration = maxDuration,
    limitOutput = false
  const updates: Update[] = []
  for (const scope of scopes) {
    const original = scope.resources,
      next = { ...original },
      allowed = original.automatic ?? unlimitedResources
    if (
      next.maxTokens === null &&
      next.maxElapsedMs === null &&
      next.maxConcurrent === null &&
      !next.money
    )
      continue
    const balance = await readBalance(
      client,
      {
        workspace,
        ...(scope.kind === 'work'
          ? { task: scope.id }
          : scope.kind === 'plan'
            ? { plan: scope.id }
            : {}),
      },
      next.money?.currency ?? null,
    )
    if (next.maxTokens !== null && balance.unknownTokens)
      return { scope: scope.kind, reason: 'usage_unknown' }
    if (next.money && (!price || price.currency !== next.money.currency || balance.unknownCost))
      return { scope: scope.kind, reason: 'price_unknown' }
    const minimum = {
      maxTokens: balance.tokens + input + 1,
      maxElapsedMs: balance.elapsed + 1,
      maxConcurrent: balance.concurrent + 1,
    }
    const reasons = {
      maxTokens: 'tokens',
      maxElapsedMs: 'duration',
      maxConcurrent: 'concurrency',
    } as const
    for (const name of ['maxConcurrent', 'maxTokens', 'maxElapsedMs'] as const) {
      const cap = next[name],
        ceiling = allowed[name]
      if (cap === null || cap >= minimum[name]) continue
      if (scope.kind !== 'workspace' && ceiling !== null && ceiling >= minimum[name])
        next[name] = ceiling
      else
        return {
          scope: scope.kind,
          reason: reasons[name],
          temporary: name === 'maxConcurrent' && cap > 0,
        }
    }
    if (next.maxTokens !== null) {
      output = Math.min(output, next.maxTokens - balance.tokens - input)
      limitOutput = true
    }
    if (next.maxElapsedMs !== null)
      duration = Math.min(duration, next.maxElapsedMs - balance.elapsed)
    if (next.money && price) {
      const minimumCost = estimatedCharge(price, input, 1)
      if (next.money.micros - balance.cost < minimumCost) {
        if (
          scope.kind === 'workspace' ||
          !allowed.money ||
          allowed.money.currency !== next.money.currency ||
          allowed.money.micros - balance.cost < minimumCost
        )
          return { scope: scope.kind, reason: 'cost' }
        next.money = allowed.money
      }
      if (price.outputMicrosPerMillion > 0) {
        const room =
          (BigInt(next.money.micros - balance.cost) * 1_000_000n -
            BigInt(input) * BigInt(price.inputMicrosPerMillion)) /
          BigInt(price.outputMicrosPerMillion)
        output = Math.min(output, Number(room))
      }
      limitOutput = true
    }
    if (
      next.maxTokens !== original.maxTokens ||
      next.maxConcurrent !== original.maxConcurrent ||
      next.maxElapsedMs !== original.maxElapsedMs ||
      next.money !== original.money
    )
      updates.push({ scope, previous: original, next })
  }
  return {
    updates,
    reservation: {
      inputTokens: input,
      outputTokens: output,
      durationMs: duration,
      limitOutput,
      costMicros: price ? estimatedCharge(price, input, output) : null,
    },
  }
}

export async function applyAutomaticResources(
  client: PoolClient,
  workspace: string,
  turn: string | null,
  changes: Update[],
) {
  for (const { scope, previous, next } of changes) {
    const plan = scope.kind === 'plan'
    await client.query(
      plan
        ? 'UPDATE work_plan_budgets SET resources=$2,version=version+1 WHERE plan_id=$1'
        : 'UPDATE work_budgets SET resources=$2,version=version+1 WHERE task_id=$1',
      [scope.id, next],
    )
    await client.query(
      'INSERT INTO work_budget_decisions(workspace_id,task_id,plan_id,turn_id,kind,policy) VALUES($1,$2,$3,$4,$5,$6)',
      [
        workspace,
        plan ? null : scope.id,
        plan ? scope.id : null,
        turn,
        plan ? 'automatic_plan' : 'automatic',
        { previous, next },
      ],
    )
  }
}
