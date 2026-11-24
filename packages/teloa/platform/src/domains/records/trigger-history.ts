import type { PoolClient } from 'pg'
import type { BusinessFact, RecordPredicate } from '@teloa/protocol'
import { recordConditions } from './conditions.ts'
export type TriggerHistory = {
  entryAt: Date | null
  entryObservedAt: Date | null
  currentMatches: boolean
  inCurrentPeriod: boolean
  isEntry: boolean
  newRound: boolean
  ambiguous: boolean
  sourceSince: Date | null
}
/** Find the first qualifying source revision in the current uninterrupted period, including known late revisions. */
export async function recordTriggerHistory(
  client: PoolClient,
  fact: BusinessFact,
  filters: RecordPredicate[],
  reset: RecordPredicate[] | undefined,
  priorBasis: string | null,
) {
  const values: unknown[] = [fact.recordId, fact.id, priorBasis]
  const matches = recordConditions(filters, values, 'v.fields').join(' AND ') || 'TRUE'
  const resets = reset ? recordConditions(reset, values, 'v.fields').join(' AND ') : undefined
  const query = `WITH entries AS (
    SELECT f.*,CASE WHEN f.rule_id IS NULL THEN v.version ELSE f.source_order END AS sequence,NOT v.withdrawn AND COALESCE((${matches}),false) AS matches,
       ${resets ? 'NOT v.withdrawn AND COALESCE((' + resets + '),false)' : 'FALSE'} AS explicit_reset
    FROM business_source_facts f JOIN business_record_versions v ON v.id=f.version_id WHERE f.record_id=$1),
    ordering AS (SELECT count(DISTINCT sequence)=count(*) AS by_sequence,
      count(DISTINCT occurred_at)=count(*) AS by_time, bool_or(disposition='order-unknown') AS ambiguous FROM entries),
    ranked AS (SELECT e.*,row_number() OVER(ORDER BY CASE WHEN o.by_sequence THEN sequence END,
      CASE WHEN NOT o.by_sequence AND o.by_time THEN occurred_at END,position) AS n
      FROM entries e CROSS JOIN ordering o WHERE e.disposition<>'order-unknown' OR o.by_sequence OR o.by_time),
    current AS(SELECT r.* FROM ranked r JOIN business_record_index i ON i.current_fact_id=r.id AND i.id=$1),
    last_miss AS(SELECT COALESCE(max(r.n),0) AS n FROM ranked r,current c WHERE r.n<=c.n AND NOT r.matches),
    entry AS(SELECT r.* FROM ranked r,current c,last_miss m WHERE c.matches AND r.n>m.n AND r.n<=c.n ORDER BY r.n LIMIT 1)
    SELECT e.occurred_at AS "entryAt",e.observed_at AS "entryObservedAt",c.matches AS "currentMatches",
      COALESCE(f.n>=e.n AND f.n<=c.n AND f.matches,FALSE) AS "inCurrentPeriod",COALESCE(e.id=$2,false) AS "isEntry",
      EXISTS(SELECT 1 FROM ranked r,ranked basis WHERE basis.id=$3 AND r.n>basis.n AND r.n<c.n AND ${resets ? 'r.explicit_reset' : 'NOT r.matches'}) AS "newRound",
      o.ambiguous,s.effective_at AS "sourceSince"
      FROM current c LEFT JOIN business_sync_rules rule ON rule.id=c.rule_id LEFT JOIN business_sources s ON s.id=rule.source_id
      CROSS JOIN ordering o LEFT JOIN entry e ON TRUE LEFT JOIN ranked f ON f.id=$2`
  return (await client.query<TriggerHistory>(query, values)).rows[0]!
}
