import type { PoolClient } from 'pg'
import type { EmployeeMaterialGrant, MaterialGrantView } from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'

export async function requireMaterialEmployee(
  c: PoolClient,
  owner: TeamScope,
  team: string,
  employee: string,
) {
  const actor = await c.query(
    `SELECT e.id FROM team_employees e JOIN visible_teams t ON t.id=e.team_id JOIN workspaces w ON w.id=t.workspace_id
    WHERE e.id::text=$1 AND t.id::text=$2 AND w.id=$3 AND w.owner_id=$4 AND e.status='active' AND NOT t.is_example FOR SHARE OF e`,
    [employee, team, owner.workspace.id, owner.userId],
  )
  if (!actor.rowCount) throw new HttpError(404, 'material_employee_unavailable')
}
export async function requireMaterialAccess(
  c: PoolClient,
  owner: TeamScope,
  team: string,
  employee: string,
  doc: string,
  edit = false,
) {
  await requireMaterialEmployee(c, owner, team, employee)
  const grant = await c.query(
    `SELECT g.employee_id FROM material_employee_grants g JOIN material_team_uses u ON u.team_id=g.team_id AND u.document_id=g.document_id
    WHERE g.team_id=$1 AND g.employee_id=$2 AND g.document_id::text=$3 AND u.active AND g.access IN ('read','edit') AND (NOT $4 OR g.access='edit') FOR SHARE OF g,u`,
    [team, employee, doc, edit],
  )
  if (!grant.rowCount) throw new HttpError(404, 'team_material_not_found')
}
export async function materialGrants(
  c: PoolClient,
  owner: TeamScope,
  team: string,
  document: string,
) {
  await requireFormalTeam(c, owner, team)
  const active = await c.query(
    'SELECT 1 FROM material_team_uses WHERE team_id=$1 AND document_id::text=$2 AND active',
    [team, document],
  )
  if (!active.rowCount) throw new HttpError(404, 'team_material_not_found')
  return (
    await c.query<MaterialGrantView>(
      `SELECT e.id,e.name,e.status,COALESCE(g.access,'none') AS access,COALESCE(g.revision,0) AS revision
    FROM team_employees e LEFT JOIN material_employee_grants g ON g.employee_id=e.id AND g.team_id=e.team_id AND g.document_id=$2
    WHERE e.team_id=$1 ORDER BY e.name,e.id`,
      [team, document],
    )
  ).rows
}
export async function changeMaterialGrant(
  c: PoolClient,
  owner: TeamScope,
  team: string,
  doc: string,
  employee: string,
  input: EmployeeMaterialGrant,
) {
  await requireFormalTeam(c, owner, team)
  const use = await c.query(
    'SELECT 1 FROM material_team_uses WHERE team_id=$1 AND document_id::text=$2 AND active FOR UPDATE',
    [team, doc],
  )
  if (!use.rowCount) throw new HttpError(404, 'team_material_not_found')
  const candidate = (
    await c.query<{ status: string }>(
      'SELECT status FROM team_employees WHERE id::text=$1 AND team_id=$2 FOR SHARE',
      [employee, team],
    )
  ).rows[0]
  if (!candidate) throw new HttpError(404, 'material_employee_unavailable')
  const old = (
    await c.query<{ access: string; revision: number }>(
      'SELECT access,revision FROM material_employee_grants WHERE team_id=$1 AND document_id=$2 AND employee_id=$3 FOR UPDATE',
      [team, doc, employee],
    )
  ).rows[0] ?? { access: 'none', revision: 0 }
  if (old.revision !== input.expectedRevision) {
    if (old.revision === input.expectedRevision + 1 && old.access === input.access) return old
    throw new HttpError(409, 'material_grant_changed')
  }
  if (old.access === input.access) return old
  if (candidate.status === 'retired' && input.access !== 'none')
    throw new HttpError(409, 'material_employee_unavailable')
  const row = (
    await c.query<{ access: string; revision: number }>(
      `INSERT INTO material_employee_grants(team_id,document_id,employee_id,access)VALUES($1,$2,$3,$4)
    ON CONFLICT(team_id,document_id,employee_id) DO UPDATE SET access=EXCLUDED.access,revision=material_employee_grants.revision+1 RETURNING access,revision`,
      [team, doc, employee, input.access],
    )
  ).rows[0]!
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  return row
}
