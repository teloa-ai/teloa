import type { PoolClient } from 'pg'
import type {
  PublicationJob,
  PublicationRule,
  PublicationRuleDefinition,
  SavePublicationRule,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { destination } from './sources.ts'

type StoredRule = { id: string; revision: number; definition: PublicationRuleDefinition }
const unpack = (r: StoredRule): PublicationRule => ({
  id: r.id,
  revision: r.revision,
  ...r.definition,
})

async function once<T>(
  c: PoolClient,
  owner: TeamScope,
  requestId: string,
  input: object,
  perform: () => Promise<T>,
) {
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    owner.workspace.id + ':publication-rule:' + requestId,
  ])
  const digest = sha256(canonicalJson(input))
  const previous = (
    await c.query<{ signature: string; receipt: T }>(
      'SELECT signature,receipt FROM project_publication_requests WHERE workspace_id=$1 AND request_id=$2',
      [owner.workspace.id, requestId],
    )
  ).rows[0]
  if (previous) {
    if (previous.signature !== digest) throw new HttpError(409, 'publication_request_changed')
    return previous.receipt
  }
  const result = await perform()
  await c.query(
    'INSERT INTO project_publication_requests(workspace_id,request_id,signature,receipt)VALUES($1,$2,$3,$4)',
    [owner.workspace.id, requestId, digest, result],
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  return result
}

export async function listRules(c: PoolClient, owner: TeamScope) {
  const rows = await c.query<StoredRule>(
    "SELECT id,revision,definition FROM project_publication_rules WHERE workspace_id=$1 AND owner_id=$2 ORDER BY lower(definition->>'name'),id",
    [owner.workspace.id, owner.userId],
  )
  return rows.rows.map(unpack)
}
export async function ruleEvidence(
  c: PoolClient,
  owner: TeamScope,
  project: string,
  before: string | null = null,
  ids?: string[],
) {
  await destination(c, owner, { kind: 'project', id: project })
  const rows = await c.query<{ id: string; title: string; digest: string }>(
    `SELECT DISTINCT e.id,e.title,e.digest FROM work_briefs b JOIN work_report_versions v ON v.brief_id=b.id
    JOIN work_report_evidence x ON x.report_id=v.id JOIN business_evidence e ON e.id=x.evidence_id AND e.complete AND e.team_id=b.team_id
    WHERE b.kind='project' AND b.project_id=$1 AND ($2::uuid IS NULL OR e.id<$2) AND ($3::uuid[] IS NULL OR e.id=ANY($3)) ORDER BY e.id DESC LIMIT 51`,
    [project, before, ids ?? null],
  )
  return { items: rows.rows.slice(0, 50), next: rows.rows.length > 50 ? rows.rows[49]!.id : null }
}
export function saveRule(c: PoolClient, owner: TeamScope, input: SavePublicationRule) {
  return once(c, owner, input.requestId, input, async () => {
    // Serializes the unique active project/destination pair as well as competing edits.
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,1))', [
      owner.workspace.id + ':publication-rules',
    ])
    const old = (
      await c.query<StoredRule & { owner_id: string; workspace_id: string }>(
        'SELECT id,revision,definition,owner_id,workspace_id FROM project_publication_rules WHERE id=$1 FOR UPDATE',
        [input.ruleId],
      )
    ).rows[0]
    if (old && (old.owner_id !== owner.userId || old.workspace_id !== owner.workspace.id))
      throw new HttpError(404, 'publication_rule_not_found')
    if ((old?.revision ?? 0) !== input.expectedRevision)
      throw new HttpError(409, 'publication_rule_changed')
    const d = input.definition
    // A disabled destination may have been archived. Its owner can still retire the existing rule.
    const disablingOnly =
      old &&
      !d.enabled &&
      old.definition.projectId === d.projectId &&
      canonicalJson(old.definition.target) === canonicalJson(d.target) &&
      canonicalJson(old.definition.evidenceIds) === canonicalJson(d.evidenceIds)
    if (!disablingOnly) {
      await destination(c, owner, { kind: 'project', id: d.projectId })
      await destination(c, owner, d.target)
      if (
        d.evidenceIds.length &&
        (await ruleEvidence(c, owner, d.projectId, null, d.evidenceIds)).items.length !==
          d.evidenceIds.length
      )
        throw new HttpError(422, 'publication_evidence_not_in_project')
    }
    if (
      d.enabled &&
      (
        await c.query(
          "SELECT 1 FROM project_publication_rules WHERE id<>$1 AND project_id=$2 AND enabled AND definition->'target'=$3::jsonb",
          [input.ruleId, d.projectId, d.target],
        )
      ).rowCount
    )
      throw new HttpError(409, 'publication_rule_already_enabled')
    const revision = input.expectedRevision + 1
    await c.query(
      `INSERT INTO project_publication_rules(id,workspace_id,owner_id,revision,project_id,enabled,definition) VALUES($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,project_id=excluded.project_id,enabled=excluded.enabled,definition=excluded.definition`,
      [input.ruleId, owner.workspace.id, owner.userId, revision, d.projectId, d.enabled, d],
    )
    await c.query(
      'INSERT INTO project_publication_rule_versions(rule_id,revision,definition)VALUES($1,$2,$3)',
      [input.ruleId, revision, d],
    )
    await c.query(
      "UPDATE project_publication_jobs SET state='cancelled',reason='rule_changed',updated_at=clock_timestamp() WHERE rule_id=$1 AND revision<>$2 AND state IN('pending','failed')",
      [input.ruleId, revision],
    )
    return { id: input.ruleId, revision, ...d }
  })
}
export async function listJobs(c: PoolClient, owner: TeamScope, before: string | null) {
  const rows = await c.query<PublicationJob>(
    `SELECT j.id,j.rule_id AS "ruleId",j.revision AS "ruleRevision",v.definition->>'name' AS "ruleName",v.definition->'target' AS target,
    (r.revision=j.revision AND r.enabled) AS current,j.report_id AS "reportId",t.task_id AS "taskId",t.team_id AS "teamId",s.version,j.state,j.attempts,j.reason,j.publication_id AS "publicationId",j.updated_at AS "updatedAt"
    FROM project_publication_jobs j JOIN project_publication_rules r ON r.id=j.rule_id JOIN project_publication_rule_versions v ON v.rule_id=j.rule_id AND v.revision=j.revision
    JOIN work_report_versions s ON s.id=j.report_id JOIN work_assignments t ON t.task_id=s.task_id WHERE r.workspace_id=$1 AND r.owner_id=$2
    AND ($3::uuid IS NULL OR (j.created_at,j.id)<(SELECT k.created_at,k.id FROM project_publication_jobs k JOIN project_publication_rules q ON q.id=k.rule_id WHERE k.id=$3 AND q.workspace_id=$1 AND q.owner_id=$2))
    ORDER BY j.created_at DESC,j.id DESC LIMIT 51`,
    [owner.workspace.id, owner.userId, before],
  )
  return { items: rows.rows.slice(0, 50), next: rows.rows.length > 50 ? rows.rows[49]!.id : null }
}
export function retryJob(
  c: PoolClient,
  owner: TeamScope,
  id: string,
  requestId: string,
  attempts: number,
) {
  return once(c, owner, requestId, { id, attempts, retry: true }, async () => {
    const result = await c.query(
      `UPDATE project_publication_jobs j SET state='pending',reason=NULL,updated_at=clock_timestamp() FROM project_publication_rules r
     WHERE j.id=$1 AND j.rule_id=r.id AND r.workspace_id=$2 AND r.owner_id=$3 AND r.revision=j.revision AND r.enabled AND j.state='failed' AND j.attempts=$4`,
      [id, owner.workspace.id, owner.userId, attempts],
    )
    if (!result.rowCount) throw new HttpError(409, 'publication_retry_unavailable')
    return { id }
  })
}
