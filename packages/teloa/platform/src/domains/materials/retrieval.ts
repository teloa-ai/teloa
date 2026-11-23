import type { PoolClient } from 'pg'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'
import { requireMaterialEmployee } from './employee-access.ts'
import { HttpError } from '../http/index.ts'

// Overlap by the longest allowed query so a match across a passage boundary remains visible.
const queryLimit = 120
export async function indexPassages(
  client: PoolClient,
  document: string,
  version: number,
  body: string,
) {
  const chars = Array.from(body),
    passages: string[] = []
  for (let offset = 0; offset < chars.length; offset += 1024)
    passages.push(chars.slice(offset, offset + 1024 + queryLimit).join(''))
  await client.query(
    `INSERT INTO material_search_passages(document_id,version,ordinal,passage)
    SELECT $1,$2,n,passage FROM unnest($3::text[]) WITH ORDINALITY AS p(passage,n)`,
    [document, version, passages],
  )
}
export async function searchTeamMaterials(
  client: PoolClient,
  owner: TeamScope,
  team: string,
  q: string,
  before: string | null,
  employee: string | null = null,
) {
  await requireFormalTeam(client, owner, team)
  if (employee !== null) await requireMaterialEmployee(client, owner, team, employee)
  if (!q || q.length > queryLimit || q.includes('\0'))
    throw new HttpError(422, 'invalid_material_query')
  const results = await client.query<{
    documentId: string
    version: number
    title: string
    digest: string
    excerpt: string
  }>(
    `WITH allowed AS MATERIALIZED (
         SELECT v.document_id,v.version,v.title,v.digest FROM material_team_uses u JOIN material_documents d ON d.id=u.document_id
         JOIN material_versions v ON v.document_id=d.id AND v.version=COALESCE(u.local_version,u.version,d.head)
         WHERE u.team_id=$1 AND u.active AND u.searchable AND d.workspace_id=$2 AND d.owner_id=$3 AND ($5::text IS NULL OR d.id::text>$5) AND ($6::uuid IS NULL OR EXISTS(SELECT 1 FROM material_employee_grants g WHERE g.document_id=d.id AND g.team_id=u.team_id AND g.employee_id=$6 AND g.access IN ('read','edit')))
       )
       SELECT a.document_id AS "documentId",a.version,a.title,a.digest,
         CASE WHEN hit.pos>0 THEN substr(hit.passage,greatest(1,hit.pos-48),192) ELSE a.title END AS excerpt
       FROM allowed a JOIN LATERAL (
         SELECT p.passage,strpos(lower(p.passage),lower($4)) AS pos FROM material_search_passages p
         WHERE p.document_id=a.document_id AND p.version=a.version AND (strpos(lower(p.passage),lower($4))>0 OR strpos(lower(a.title),lower($4))>0)
         ORDER BY p.ordinal LIMIT 1
       ) hit ON true ORDER BY a.document_id LIMIT 101`,
    [team, owner.workspace.id, owner.userId, q, before, employee],
  )
  const items = results.rows.slice(0, 100)
  return { items, next: results.rows.length > 100 ? items.at(-1)!.documentId : null }
}
