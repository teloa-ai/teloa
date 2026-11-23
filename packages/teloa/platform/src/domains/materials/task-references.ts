import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { AssignmentSummary, FixedMaterialRef, MaterialTaskReference } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { teamMaterialVersion } from './team-use.ts'
import { requireMaterialEmployee } from './employee-access.ts'

/** Package dependencies suggest sources. Pin only installed editions the assigned employee can already use. */
export async function pinTemplateMaterials(c: PoolClient, task: AssignmentSummary) {
  if (!task.templateVersionId) return
  await c.query(
    `INSERT INTO work_material_references(task_id,document_id,version)
  SELECT $1,m.document_id,COALESCE(u.local_version,u.version,d.head) FROM team_versions template CROSS JOIN LATERAL jsonb_array_elements(template.definition->'dependencies') x
    JOIN team_resources r ON r.kind='material' AND r.team_id=$2 AND r.resource_key=x->'resource'->>'key' AND r.source=x->'resource'->>'source'
    JOIN team_versions v ON v.id=r.version_id AND v.version=x->'resource'->>'version'
    JOIN material_package_uses m ON m.resource_id=r.id JOIN material_team_uses u ON u.team_id=$2 AND u.document_id=m.document_id AND u.active JOIN material_documents d ON d.id=u.document_id
    JOIN material_employee_grants g ON g.team_id=u.team_id AND g.document_id=u.document_id AND g.employee_id=$3 AND g.access IN ('read','edit')
    WHERE template.id=$4 AND x->'resource'->>'kind'='material' ON CONFLICT DO NOTHING`,
    [task.taskId, task.teamId, task.employeeId, task.templateVersionId],
  )
}
export async function taskMaterials(
  c: PoolClient,
  scope: TeamScope,
  task: AssignmentSummary,
  team: string,
  employee: string | null,
  after: string | null = null,
) {
  if (employee !== null) await requireMaterialEmployee(c, scope, team, employee)
  const { rows } = await c.query<MaterialTaskReference>(
    `SELECT v.document_id AS "documentId",v.version,v.title,v.digest,ref.revision FROM work_material_references ref
    JOIN material_versions v USING(document_id,version) JOIN material_documents d ON d.id=v.document_id AND d.workspace_id=$5 AND d.owner_id=$6
    JOIN material_team_uses u ON u.team_id=$2 AND u.document_id=d.id AND u.active AND (v.team_id IS NULL OR v.team_id=u.team_id)
    WHERE ref.task_id=$1 AND ref.active AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM material_employee_grants g WHERE g.team_id=u.team_id AND g.document_id=u.document_id AND g.employee_id=$3 AND g.access IN('read','edit')))
    AND ($4::text IS NULL OR (v.document_id::text||':'||lpad(v.version::text,10,'0'))>$4)
    ORDER BY v.document_id,v.version LIMIT 33`,
    [task.taskId, team, employee, after, scope.workspace.id, scope.userId],
  )
  const items = rows.slice(0, 32),
    last = items.at(-1)
  return {
    items,
    next:
      rows.length > 32 && last
        ? last.documentId + ':' + String(last.version).padStart(10, '0')
        : null,
  }
}
export async function taskMaterialState(
  c: PoolClient,
  taskId: string,
  document: string,
  version: number,
) {
  const { rows } = await c.query<{ active: boolean; revision: number }>(
    'SELECT active,revision FROM work_material_references WHERE task_id=$1 AND document_id=$2 AND version=$3',
    [taskId, document, version],
  )
  return rows[0] ?? { active: false, revision: 0 }
}
export async function setTaskMaterial(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  task: AssignmentSummary,
  ref: FixedMaterialRef,
  active: boolean,
  expected: number,
) {
  if (['completed', 'cancelled'].includes(task.state)) throw new HttpError(409, 'task_closed')
  // The caller holds the assignment row lock, including when this reference does not exist yet.
  const existing = await taskMaterialState(c, task.taskId, ref.documentId, ref.version)
  if (active) {
    const version = await teamMaterialVersion(
      ctx.materials,
      c,
      owner,
      task.teamId,
      ref.documentId,
      ref.version,
      task.employeeId,
    )
    if (version.digest !== ref.digest) throw new HttpError(409, 'material_digest_changed')
  }
  if (
    existing.revision !== expected &&
    !(existing.active === active && existing.revision === expected + 1)
  )
    throw new HttpError(409, 'material_reference_changed')
  if (existing.active === active) return existing
  const { rows } = await c.query<{ active: boolean; revision: number }>(
    `INSERT INTO work_material_references(task_id,document_id,version,active)VALUES($1,$2,$3,$4)
    ON CONFLICT(task_id,document_id,version)DO UPDATE SET active=EXCLUDED.active,revision=work_material_references.revision+1 RETURNING active,revision`,
    [task.taskId, ref.documentId, ref.version, active],
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  return rows[0]!
}
