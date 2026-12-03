import type { EmbeddingLibrary } from './embedding/library.ts'
import type { PoolClient } from 'pg'
import {
  materialExcerptLimit,
  type MaterialExcerpt,
  type MaterialExcerptRange,
} from '@teloa/protocol'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'
import { requireMaterialEmployee } from './employee-access.ts'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { lockTeamSearchEdition } from './search-enrollment.ts'
import { teamMaterialVersion } from './team-use.ts'
import type { MaterialStore } from './store.ts'

// Overlap by the longest allowed query so a match across a passage boundary remains visible.
const queryLimit = 120
const passageStep = 1024
export async function indexPassages(
  client: PoolClient,
  document: string,
  version: number,
  body: string,
) {
  const chars = Array.from(body),
    passages: string[] = []
  for (let offset = 0; offset < chars.length; offset += passageStep)
    passages.push(chars.slice(offset, offset + passageStep + queryLimit).join(''))
  await client.query(
    `INSERT INTO material_search_passages(document_id,version,ordinal,passage)
    SELECT $1,$2,n,passage FROM unnest($3::text[]) WITH ORDINALITY AS p(passage,n)`,
    [document, version, passages],
  )
  return passages.length
}

export async function rebuildMaterialIndex(
  client: PoolClient,
  store: MaterialStore,
  owner: TeamScope,
  team: string,
  document: string,
  version: number,
  digest: string,
) {
  const use = await lockTeamSearchEdition(client, owner, store, team, document)
  if (!use.searchable) throw new HttpError(404, 'team_material_not_found')
  if (use.version !== version) throw new HttpError(409, 'material_search_edition_changed')
  const edition = await store.version(client, document, version)
  if (edition.digest !== digest) throw new HttpError(409, 'material_digest_changed')
  // Read and verify the fixed body before replacing derived passages, in the same transaction.
  const { body } = await store.content(edition)
  await client.query('DELETE FROM material_search_passages WHERE document_id=$1 AND version=$2', [
    document,
    version,
  ])
  const passages = await indexPassages(client, document, version, body)
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
  return { documentId: document, version, digest, passages }
}
export async function searchTeamMaterials(
  client: PoolClient,
  owner: TeamScope,
  team: string,
  q: string,
  before: string | null,
  employee: string | null = null,
  project: string | null = null,
  pageSize = 100,
  embeddings?: EmbeddingLibrary,
) {
  await requireFormalTeam(client, owner, team)
  if (employee !== null) await requireMaterialEmployee(client, owner, team, employee)
  if (!q || q.length > queryLimit || q.includes('\0'))
    throw new HttpError(422, 'invalid_material_query')
  const semantic = await embeddings?.query(owner.workspace.id, q, client)
  const results = await client.query<{
    documentId: string
    version: number
    title: string
    digest: string
    excerpt: string
    start: number | null
    pageKey: string
    projectShareId: string | null
  }>(
    `WITH authorized AS MATERIALIZED (
         SELECT v.document_id,v.version,v.title,v.digest,NULL::uuid AS share_id FROM material_team_uses u JOIN material_documents d ON d.id=u.document_id
         JOIN material_versions v ON v.document_id=d.id AND v.version=COALESCE(u.local_version,u.version,d.head)
         WHERE u.team_id=$1 AND u.active AND u.searchable AND d.workspace_id=$2 AND d.owner_id=$3 AND ($6::uuid IS NULL OR EXISTS(
           SELECT 1 FROM material_employee_grants g WHERE g.document_id=d.id AND g.team_id=u.team_id AND g.employee_id=$6 AND g.access IN ('read','edit')))
         UNION ALL
         SELECT s.document_id,s.version,v.title,v.digest,s.id FROM project_member_material_editions s
         JOIN material_versions v ON v.document_id=s.document_id AND v.version=s.version
         WHERE s.team_id=$1 AND s.workspace_id=$2 AND s.owner_id=$3 AND s.employee_id=$6 AND s.project_id=$9 AND s.searchable
       ), allowed AS (
         SELECT DISTINCT ON (document_id,version) *,coalesce(share_id,document_id) AS page_key FROM authorized
         ORDER BY document_id,version,share_id NULLS FIRST
       )
${
  semantic
    ? `       , scored AS (
           SELECT a.*, hit.ordinal,hit.passage,hit.pos,
             (strpos(lower(a.title),lower($4))>0 OR coalesce(hit.pos,0)>0) AS lexical, hit.score
           FROM allowed a LEFT JOIN LATERAL (
             SELECT p.ordinal,p.passage,strpos(lower(p.passage),lower($4)) AS pos,
               (SELECT sum(v::double precision*qv) FROM unnest(e.embedding,$12::real[]) AS coord(v,qv)
                  WHERE e.ordinal IS NOT NULL) AS score
             FROM material_search_passages p
             LEFT JOIN material_passage_embeddings e ON (e.document_id,e.version,e.ordinal)=(p.document_id,p.version,p.ordinal)
               AND e.profile_hash=$11 AND EXISTS(SELECT 1 FROM workspace_embedding_models m WHERE m.workspace_id=$2 AND m.profile_hash=$11)
             WHERE p.document_id=a.document_id AND p.version=a.version
               AND (strpos(lower(p.passage),lower($4))>0 OR e.ordinal IS NOT NULL)
             ORDER BY (strpos(lower(p.passage),lower($4))>0) DESC,score DESC NULLS LAST,p.ordinal LIMIT 1
           ) hit ON true
         ), ranked AS (
           SELECT *,row_number() OVER (ORDER BY lexical DESC,score DESC NULLS LAST,page_key) AS position,
             count(*) FILTER (WHERE NOT lexical) OVER (ORDER BY lexical DESC,score DESC NULLS LAST,page_key) AS semantic_position
           FROM scored WHERE lexical OR score>0
         )
         SELECT document_id AS "documentId",version,title,digest,share_id AS "projectShareId",page_key AS "pageKey",
           CASE WHEN ordinal IS NULL THEN title ELSE substr(passage,greatest(1,pos-48),$8::int) END AS excerpt,
           (ordinal-1)*$7::int+greatest(0,pos-49) AS start
         FROM ranked WHERE (lexical OR semantic_position<=8) AND ($5::uuid IS NULL
           OR position>(SELECT position FROM ranked WHERE page_key=$5)) ORDER BY position`
    : `       SELECT a.document_id AS "documentId",a.version,a.title,a.digest,a.share_id AS "projectShareId",a.page_key AS "pageKey",
         CASE WHEN hit.pos IS NULL THEN a.title ELSE substr(hit.passage,greatest(1,hit.pos-48),$8::int) END AS excerpt,
         (hit.ordinal-1)*$7::int+greatest(0,hit.pos-49) AS start
       FROM allowed a LEFT JOIN LATERAL (
         SELECT p.ordinal,p.passage,strpos(lower(p.passage),lower($4)) AS pos FROM material_search_passages p
         WHERE p.document_id=a.document_id AND p.version=a.version AND strpos(lower(p.passage),lower($4))>0
         ORDER BY p.ordinal LIMIT 1
       ) hit ON true WHERE ($5::uuid IS NULL OR a.page_key>$5) AND (hit.pos IS NOT NULL OR strpos(lower(a.title),lower($4))>0)
       ORDER BY a.page_key`
} LIMIT $10`,
    [
      team,
      owner.workspace.id,
      owner.userId,
      q,
      before,
      employee,
      passageStep,
      materialExcerptLimit,
      project,
      pageSize + 1,
      ...(semantic ? [semantic.profile, semantic.vector] : []),
    ],
  )
  const visible = results.rows.slice(0, pageSize)
  const items = visible.map(
    ({ start, projectShareId, documentId, version, title, digest, excerpt }) => ({
      documentId,
      version,
      title,
      digest,
      excerpt,
      ...(projectShareId ? { projectShareId } : {}),
      range: start === null ? null : { start, end: start + Array.from(excerpt).length },
    }),
  )
  return { items, next: results.rows.length > pageSize ? visible.at(-1)!.pageKey : null }
}

export async function readSearchExcerpt(
  c: PoolClient,
  store: MaterialStore,
  owner: TeamScope,
  team: string,
  employee: string | null,
  document: string,
  version: number,
  digest: string,
  range: MaterialExcerptRange,
): Promise<MaterialExcerpt> {
  const edition = await teamMaterialVersion(store, c, owner, team, document, version, employee, {
    searchable: true,
  })
  if (edition.digest !== digest) throw new HttpError(409, 'material_digest_changed')
  return (await readMaterialExcerpts(store, edition, [range]))[0]!
}

export async function readMaterialExcerpts(
  store: MaterialStore,
  edition: Awaited<ReturnType<MaterialStore['version']>>,
  ranges: MaterialExcerptRange[],
): Promise<MaterialExcerpt[]> {
  const { body } = await store.content(edition)
  const chars = Array.from(body)
  return ranges.map((range) => {
    if (range.end > chars.length) throw new HttpError(422, 'invalid_material_excerpt')
    const text = chars.slice(range.start, range.end).join('')
    const firstLine = chars.slice(0, range.start).join('').split('\n').length
    const lastLine = firstLine + text.replace(/\n$/, '').split('\n').length - 1
    return {
      documentId: edition.documentId,
      version: edition.version,
      digest: edition.digest,
      title: edition.title,
      start: range.start,
      end: range.end,
      text,
      firstLine,
      lastLine,
    }
  })
}
