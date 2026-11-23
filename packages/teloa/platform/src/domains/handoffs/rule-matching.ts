import type { PoolClient } from 'pg'
import {
  versionKey,
  type AssignmentSummary,
  type HandoffRuleOffer,
  type TeamHandoffRule,
  type EmployeeHandoffRequest,
} from '@teloa/protocol'
import { recordConditions } from '../records/index.ts'

type RuleRow = { definition: TeamHandoffRule; revision: number; employeeId: string | null }

/** An employee learns only the rules for its own role and this task. Current facts must still qualify at dispatch. */
export async function matchingRules(client: PoolClient, task: AssignmentSummary, employee: string) {
  const rows = (
    await client.query<RuleRow>(
      `SELECT rules.definition,rules.revision,rules.employee_id AS "employeeId"
    FROM team_employees e JOIN team_resources r ON r.id=e.resource_id JOIN team_versions v ON v.id=r.version_id
    JOIN team_handoff_rules rules ON rules.team_id=e.team_id AND rules.definition->'sender'->>'source'=v.source
     AND rules.definition->'sender'->>'key'=v.resource_key AND rules.definition->'sender'->>'version'=v.version
    WHERE e.id=$1 AND e.team_id=$2 AND e.status='active' ORDER BY rules.rule_key FOR SHARE OF e,r,rules`,
      [employee, task.teamId],
    )
  ).rows
  if (!rows.length) return []
  const basis = (
    await client.query<{ template: string | null; record: string | null }>(
      `SELECT
    t.source||'/'||t.kind||'/'||t.resource_key||'@'||t.version AS template,
    rv.source||'/'||rv.kind||'/'||rv.resource_key||'@'||rv.version AS record FROM work_assignments a
    LEFT JOIN team_versions t ON t.id=a.template_version_id LEFT JOIN business_source_facts f ON f.id=a.first_fact
    LEFT JOIN business_record_versions v ON v.id=f.version_id LEFT JOIN team_versions rv ON rv.id=v.record_type_version WHERE a.task_id=$1`,
      [task.taskId],
    )
  ).rows[0]!
  const result: RuleRow[] = []
  for (const row of rows) {
    const w = row.definition.when
    if (
      (w.taskTemplate && versionKey(w.taskTemplate) !== basis.template) ||
      (w.recordType && versionKey(w.recordType) !== basis.record)
    )
      continue
    if (task.recordId) {
      const values: unknown[] = [task.recordId, task.factId]
      const predicates = recordConditions(w.conditions, values, 'v.fields')
      const eligible = await client.query(
        `SELECT 1 FROM business_record_index idx WHERE idx.id=$1
        AND NOT EXISTS(SELECT 1 FROM business_source_facts f JOIN business_record_versions v ON v.id=f.version_id
        WHERE (f.id=idx.current_fact_id OR f.id=$2) AND (v.withdrawn OR NOT COALESCE((` +
          (predicates.join(' AND ') || 'TRUE') +
          `),false))) AND idx.current_fact_id IS NOT NULL FOR SHARE OF idx`,
        values,
      )
      if (!eligible.rowCount) continue
    }
    result.push(row)
  }
  return result
}
export function ruleOffer({ definition: r, revision, employeeId }: RuleRow): HandoffRuleOffer {
  return {
    key: r.key,
    revision,
    title: r.title,
    goal: r.description,
    criteria: r.criteria ?? r.description,
    recipient:
      r.target.team.source + '/' + r.target.team.key + ' · ' + versionKey(r.target.employee),
    bound: !!employeeId,
    reviewer: r.reviewer,
    sharing: r.sharing,
  }
}
export function withinSharing(
  share: EmployeeHandoffRequest['share'],
  limits: TeamHandoffRule['sharing'],
) {
  return (
    share.fields.every((key) => limits.fields.includes(key)) &&
    (!share.evidence.length || limits.evidence) &&
    (!share.report ||
      (limits.report !== 'none' && (!share.report.includeBody || limits.report === 'body')))
  )
}
