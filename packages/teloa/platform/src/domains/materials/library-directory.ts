import { materialId } from '@teloa/protocol'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { libraryView, type LibraryItem } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { materialVersionColumns } from './store.ts'

const query = z.strictObject({
  view: libraryView.default('recent'),
  folder: z.uuid().optional(),
  direct: z.literal('1').optional(),
  q: z
    .string()
    .trim()
    .max(240)
    .refine((s) => !s.includes('\0'))
    .default(''),
  cursor: z.string().min(1).max(4096).optional(),
})
const cursorTuple = z.tuple([
  z.hash('sha256'),
  z.string().regex(/^-?\d{1,19}$/),
  z.string().max(240),
  z.uuid(),
])
export async function requireLibraryFolder(c: PoolClient, owner: TeamScope, id: string | null) {
  if (id === null) return
  const found = await c.query(
    'SELECT 1 FROM material_library_folders WHERE id=$1 AND workspace_id=$2 AND owner_id=$3',
    [id, owner.workspace.id, owner.userId],
  )
  if (!found.rowCount) throw new HttpError(404, 'library_folder_not_found')
}

export async function listLibrary(c: PoolClient, owner: TeamScope, params: URLSearchParams) {
  const parsed = query.safeParse(Object.fromEntries(params))
  if (!parsed.success) throw new HttpError(422, 'invalid_library_query')
  const { view, folder, direct, q, cursor: before } = parsed.data
  if ((folder || direct) && view !== 'space')
    throw new HttpError(422, 'invalid_library_folder_view')
  if (folder) await requireLibraryFolder(c, owner, folder)
  const scope = sha256(
    canonicalJson([owner.workspace.id, owner.userId, view, folder ?? null, direct ?? null, q]),
  )
  let cursor: z.infer<typeof cursorTuple> | undefined
  if (before) {
    try {
      cursor = cursorTuple.parse(JSON.parse(Buffer.from(before, 'base64url').toString('utf8')))
      if (
        cursor[0] !== scope ||
        BigInt(cursor[1]) < -9223372036854775807n ||
        BigInt(cursor[1]) > 0n
      )
        throw new Error()
    } catch {
      throw new HttpError(400, 'invalid_library_cursor')
    }
  }
  const { rows } = await c.query<LibraryItem & { sort: string; total: number }>(
    `WITH RECURSIVE dirs AS (
      SELECT f.id,ARRAY[f.id] AS path,f.name AS location FROM material_library_folders f
      WHERE f.workspace_id=$1 AND f.owner_id=$2 AND f.parent IS NULL
      UNION ALL SELECT f.id,d.path||f.id,d.location||' / '||f.name FROM dirs d JOIN material_library_folders f ON f.parent=d.id
      WHERE f.workspace_id=$1 AND f.owner_id=$2
    ), listed AS (
      SELECT ${materialVersionColumns},d.source,i.folder,coalesce(dir.location,'') AS location,
        coalesce(i.favorite,false) AS favorite,i.visited_at AS "visitedAt",CASE WHEN $3='recent' THEN -i.last_visit ELSE 0 END AS sort
      FROM material_documents d JOIN material_versions v ON v.document_id=d.id AND v.version=d.head AND v.team_id IS NULL
      LEFT JOIN material_library_items i ON i.document_id=d.id AND i.workspace_id=d.workspace_id AND i.owner_id=d.owner_id
      LEFT JOIN dirs dir ON dir.id=i.folder
      WHERE d.workspace_id=$1 AND d.owner_id=$2
        AND ($3<>'star' OR i.favorite) AND ($3<>'recent' OR i.last_visit IS NOT NULL)
        AND ($3<>'local' OR d.source->>'kind' IN('file-import','tracked-markdown'))
        AND ($4::uuid IS NULL OR $4=ANY(dir.path))
        AND (NOT $9::boolean OR i.folder IS NOT DISTINCT FROM $4)
        AND (strpos(lower(v.title),lower($5))>0 OR strpos(lower(coalesce(dir.location,'')),lower($5))>0)
     ) SELECT p."documentId" AS id,p.source,p.folder,p.location,p.favorite,p."visitedAt",p.sort,totals.total,
       to_jsonb(p)-ARRAY['source','folder','location','favorite','visitedAt','sort'] AS latest FROM (SELECT count(*)::int AS total FROM listed) totals
      LEFT JOIN LATERAL (SELECT * FROM listed WHERE $6::bigint IS NULL OR
       (sort,title COLLATE "C","documentId")>($6::bigint,$7 COLLATE "C",$8::uuid)
       ORDER BY sort,title COLLATE "C","documentId" LIMIT 51) p ON true
       ORDER BY p.sort,p.title COLLATE "C",p."documentId"`,
    [
      owner.workspace.id,
      owner.userId,
      view,
      folder ?? null,
      q,
      cursor?.[1] ?? null,
      cursor?.[2] ?? null,
      cursor?.[3] ?? null,
      direct === '1',
    ],
  )
  const page = rows[0]?.id ? rows.slice(0, 50) : [],
    last = page.at(-1)
  return {
    total: rows[0]!.total,
    items: page.map(({ id, source, folder, location, favorite, visitedAt, latest }) => ({
      id,
      source,
      folder,
      location,
      favorite,
      visitedAt,
      latest,
    })),
    next:
      rows.length > 50 && last
        ? Buffer.from(JSON.stringify([scope, last.sort, last.latest.title, last.id])).toString(
            'base64url',
          )
        : null,
  }
}

export function materialPageCursor(url: URL) {
  const cursor = url.searchParams.get('before')
  if (cursor !== null && !materialId.safeParse(cursor).success)
    throw new HttpError(400, 'invalid_material_cursor')
  return cursor?.toLowerCase() ?? null
}
