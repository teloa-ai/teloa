import type { PoolClient } from 'pg'
import type { ModelPrice, WorkMeter } from '@teloa/protocol'

export interface MeterScope {
  workspace: string
  task?: string
  plan?: string
}
const filter =
  'workspace_id=$1 AND ($2::uuid IS NULL OR task_id=$2) AND ($3::uuid IS NULL OR plan_id=$3)'
const keys = (s: MeterScope) => [s.workspace, s.task ?? null, s.plan ?? null]

/** Read reported charges separately from estimates. A missing receipt contributes to the unknown count. */
export async function readMeter(client: PoolClient, scope: MeterScope): Promise<WorkMeter> {
  const totals = (
    await client.query(
      `SELECT coalesce(sum((usage->>'input')::numeric),0)::float8 AS "inputTokens",
     coalesce(sum((usage->>'output')::numeric),0)::float8 AS "outputTokens",
     count(*) FILTER (WHERE issued_at IS NOT NULL AND usage IS NULL)::int AS "unknownTokens",
     count(*) FILTER (WHERE issued_at IS NOT NULL AND billed IS NULL AND estimated_cost IS NULL)::int AS "unknownCost",
     coalesce(sum(elapsed),0)::float8 AS "elapsedMs24h",count(*) FILTER(WHERE active)::int AS active
     FROM work_model_meter WHERE ` + filter,
      keys(scope),
    )
  ).rows[0]
  const costs = (
    await client.query<{ currency: string; micros: number; kind: 'billed' | 'estimated' }>(
      `SELECT amount.kind,amount.currency,sum(amount.micros)::float8 AS micros FROM work_model_meter
     CROSS JOIN LATERAL (VALUES ('billed',billed->>'currency',(billed->>'micros')::numeric),
     ('estimated',price->>'currency',estimated_cost)) amount(kind,currency,micros)
     WHERE ` +
        filter +
        ' AND amount.micros IS NOT NULL GROUP BY amount.kind,amount.currency ORDER BY amount.currency',
      keys(scope),
    )
  ).rows
  const result: WorkMeter = { ...totals, billed: [], estimated: [] }
  for (const { kind, currency, micros } of costs) result[kind].push({ currency, micros })
  return result
}

export interface ResourceReservation {
  inputTokens: number
  outputTokens: number
  durationMs: number
  limitOutput: boolean
  costMicros: number | null
}
interface Balance {
  tokens: number
  elapsed: number
  concurrent: number
  cost: number
  unknownTokens: number
  unknownCost: number
}
export async function readBalance(client: PoolClient, scope: MeterScope, currency: string | null) {
  // With no receipt, retain the original reservation. A pre-metering call can have neither.
  const result = await client.query<Balance>(
    `WITH amounts AS (SELECT *,coalesce(billed->>'currency',price->>'currency') AS currency,
      coalesce((billed->>'micros')::numeric,estimated_cost,(reservation->>'costMicros')::numeric) AS charge,
      coalesce((usage->>'input')::numeric+(usage->>'output')::numeric,
       (reservation->>'inputTokens')::numeric+(reservation->>'outputTokens')::numeric) AS tokens
      FROM work_budget_meter m WHERE (task_id IS NOT NULL OR plan_id IS NOT NULL OR EXISTS(
        SELECT 1 FROM auxiliary_attempts a JOIN auxiliary_jobs j ON j.id=a.job_id
        WHERE a.id=m.id AND j.purpose='memory' AND j.subject->>'trigger'='daily')) AND ` +
      filter +
      `)
     SELECT coalesce(sum(tokens),0)::float8 AS tokens,count(*) FILTER(WHERE tokens IS NULL)::int AS "unknownTokens",
      coalesce(sum(CASE WHEN active THEN greatest(elapsed,coalesce((reservation->>'durationMs')::int,600000)) ELSE elapsed END),0)::float8 AS elapsed,
      count(*) FILTER(WHERE active)::int AS concurrent,
      count(*) FILTER(WHERE charge IS NULL OR currency IS DISTINCT FROM $4)::int AS "unknownCost",
      coalesce(sum(charge) FILTER(WHERE currency=$4),0)::float8 AS cost FROM amounts`,
    [...keys(scope), currency],
  )
  return result.rows[0]!
}

/** Integer arithmetic keeps a positive fractional micro-unit visible to the next reservation. */
export function estimatedCharge(price: ModelPrice, input: number, output: number) {
  const million = 1_000_000n
  return Number(
    (BigInt(price.inputMicrosPerMillion) * BigInt(input) +
      BigInt(price.outputMicrosPerMillion) * BigInt(output) +
      million -
      1n) /
      million,
  )
}
