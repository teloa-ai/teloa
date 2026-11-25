import type { PoolClient } from 'pg'
import type { AssignmentSummary, FixedMaterialRef } from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'
import { taskMaterials } from './task-references.ts'

type Ref = FixedMaterialRef & { title: string }
const position = (r: FixedMaterialRef) => r.documentId + ':' + String(r.version).padStart(10, '0')

// A share is scoped to one project and one edition. Rejoining a project or sharing an edition
// again creates a different grant, independent of this employee's team library.
const currentShare = ` FROM project_material_shares s JOIN projects p ON p.id=s.project_id
  JOIN project_members m ON m.project_id=p.id JOIN team_employees e ON e.id=m.employee_id
  JOIN visible_teams t ON t.id=e.team_id AND t.workspace_id=p.workspace_id AND NOT t.is_example
  JOIN material_documents d ON d.id=s.document_id AND d.workspace_id=p.workspace_id AND d.owner_id=p.owner_id
  JOIN material_versions v ON v.document_id=s.document_id AND v.version=s.version
  WHERE p.workspace_id=$1 AND p.owner_id=$2 AND p.id=$3 AND e.team_id=$4 AND e.id=$5
    AND e.status='active' AND p.state<>'archived' AND s.removed_at IS NULL`

export async function readableProjectShare(
  c: PoolClient,
  owner: TeamScope,
  project: string | null,
  team: string,
  employee: string,
  document: string,
  version: number,
  expectedShare: string | null = null,
) {
  if (!project) return null
  const { rows } = await c.query<{ id: string; membership: string }>(
    'SELECT s.id,m.membership_id AS membership' +
      currentShare +
      ' AND s.document_id=$6 AND s.version=$7 AND ($8::uuid IS NULL OR s.id=$8) FOR SHARE OF p,m,e,s',
    [owner.workspace.id, owner.userId, project, team, employee, document, version, expectedShare],
  )
  return rows[0] ?? null
}

export async function projectShareDigest(c: PoolClient, project: string) {
  // The caller already holds the project row's read lock. Re-sharing the same edition changes its share ID.
  return (
    await c.query<{ digest: string }>(
      `SELECT encode(sha256(convert_to(coalesce(string_agg(id::text,',' ORDER BY id),''),'UTF8')),'hex') AS digest
    FROM project_material_shares WHERE project_id=$1 AND removed_at IS NULL`,
      [project],
    )
  ).rows[0]!.digest
}

/** Merge task pins and explicit project grants with the material protocol's existing edition cursor. */
export async function executionMaterialReferences(
  c: PoolClient,
  owner: TeamScope,
  project: string | null,
  team: string,
  employee: string,
  task: AssignmentSummary | null,
  after: string | null = null,
) {
  const pinned = task
    ? await taskMaterials(c, owner, task, team, employee, after)
    : { items: [], next: null }
  if (!project) return pinned
  const { rows } = await c.query<Ref>(
    'SELECT s.document_id AS "documentId",s.version,v.title,v.digest' +
      currentShare +
      ` AND ($6::text IS NULL OR s.document_id::text||':'||lpad(s.version::text,10,'0')>$6)
      ORDER BY s.document_id,s.version LIMIT 33 FOR SHARE OF p,m,e,s`,
    [owner.workspace.id, owner.userId, project, team, employee, after],
  )
  const merged = new Map<string, Ref>()
  for (const ref of [...pinned.items, ...rows]) merged.set(position(ref), ref)
  const keys = [...merged.keys()].sort()
  return {
    items: keys.slice(0, 32).map((k) => merged.get(k)!),
    next: keys.length > 32 || pinned.next ? keys[31]! : null,
  }
}
