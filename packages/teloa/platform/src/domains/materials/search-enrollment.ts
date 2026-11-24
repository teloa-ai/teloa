import type { PoolClient } from 'pg'
import type {
  MaterialEnrollmentReceipt,
  MaterialRetrievalGroup,
  MaterialSearchEnrollment,
} from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'
import { requireMaterialAccess } from './employee-access.ts'
import type { MaterialStore } from './store.ts'

export async function enrollEmployeeMaterial(
  c: PoolClient,
  owner: TeamScope,
  store: MaterialStore,
  team: string,
  document: string,
  input: MaterialSearchEnrollment,
): Promise<MaterialEnrollmentReceipt> {
  await requireFormalTeam(c, owner, team)
  const doc = await store.document(c, owner, document, true)
  // Team adoption, local edits and grants can all change while a batch is running.
  // Lock in the same order as a team edit or grant change before checking the selected edition.
  const use = (
    await c.query<{ version: number; revision: number; searchable: boolean }>(
      `SELECT coalesce(local_version,version,$3::int) AS version,revision,searchable
       FROM material_team_uses WHERE team_id=$1 AND document_id=$2 AND active FOR UPDATE`,
      [team, doc.id, doc.head],
    )
  ).rows[0]
  if (!use) throw new HttpError(404, 'team_material_not_found')
  await requireMaterialAccess(c, owner, team, input.employeeId, doc.id)
  if (use.version !== input.expectedVersion)
    throw new HttpError(409, 'material_search_edition_changed')
  const target = { documentId: doc.id, version: use.version, revision: use.revision }
  if (use.searchable) return { ...target, outcome: 'present' }
  if (use.revision !== input.expectedRevision) throw new HttpError(409, 'material_team_use_changed')
  await c.query(
    'UPDATE material_team_uses SET searchable=true,revision=revision+1 WHERE document_id=$1 AND team_id=$2',
    [doc.id, team],
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  return { ...target, revision: use.revision + 1, outcome: 'added' }
}

export async function employeeRetrievalGroups(
  c: PoolClient,
  owner: TeamScope,
  store: MaterialStore,
  document: string,
  before: string | null,
) {
  const doc = await store.document(c, owner, document)
  const rows = (
    await c.query<MaterialRetrievalGroup>(
      `SELECT e.id,e.name,t.id AS "teamId",t.name AS "teamName",count(*)::int AS documents
       FROM material_employee_grants chosen
       JOIN team_employees e ON chosen.employee_id=e.id AND chosen.team_id=e.team_id
       JOIN visible_teams t ON t.id=e.team_id
       JOIN material_team_uses selected ON selected.team_id=t.id AND selected.document_id=chosen.document_id AND selected.active
       JOIN material_employee_grants g ON g.team_id=t.id AND g.employee_id=e.id AND g.access IN ('read','edit')
       JOIN material_team_uses u ON u.team_id=t.id AND u.document_id=g.document_id AND u.active
       JOIN material_documents d ON d.id=u.document_id AND d.owner_id=$2 AND d.workspace_id=$3
      WHERE chosen.document_id=$1 AND chosen.access IN ('read','edit') AND e.status='active'
        AND t.workspace_id=$3 AND NOT t.is_example AND ($4::text IS NULL OR e.id::text>$4)
      GROUP BY e.id,e.name,t.id,t.name ORDER BY e.id LIMIT 101`,
      [doc.id, owner.userId, owner.workspace.id, before],
    )
  ).rows
  const items = rows.slice(0, 100)
  return { items, next: rows.length > 100 ? items.at(-1)!.id : null }
}
