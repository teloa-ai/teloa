import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  projectMaterialChange,
  type ProjectMaterialChange,
  type ProjectMaterialContent,
  type ProjectMaterialItem,
  type WorkDirectoryPage,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import type { ProjectAssignments } from './tasks.ts'
import { commitProjectRequest, projectRecord, recordChange } from './store.ts'

const pageQuery = z.strictObject({
  revision: z.coerce.number().int().nonnegative().optional(),
  q: z
    .string()
    .trim()
    .max(240)
    .refine((s) => !s.includes('\0'))
    .default(''),
  cursor: z
    .string()
    .regex(/^[a-f0-9-]{36}:[0-9]{10}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
})
const memberQuery = z.uuid()

async function authorizeReader(
  assignments: ProjectAssignments,
  c: PoolClient,
  owner: TeamScope,
  project: string,
  raw: string | null,
) {
  const row = await projectRecord(c, owner, project)
  if (raw !== null) {
    const member = memberQuery.safeParse(raw)
    if (!member.success || row.state === 'archived')
      throw new HttpError(404, 'project_material_unavailable')
    await assignments.requireMember(c, owner, project, member.data)
  }
  return row
}

async function page(
  c: PoolClient,
  owner: TeamScope,
  project: string,
  candidates: boolean,
  q: z.infer<typeof pageQuery>,
): Promise<WorkDirectoryPage<ProjectMaterialItem>> {
  // Pick original editions explicitly. A project task that happens to use a document is not a project share.
  const selection = candidates
    ? `v.document_id::text||':'||lpad(v.version::text,10,'0') AS id,false AS searchable`
    : 's.id::text AS id,s.searchable'
  const share = candidates
    ? `NOT EXISTS(SELECT 1 FROM project_material_shares s WHERE s.project_id=$3
                AND s.document_id=v.document_id AND s.version=v.version AND s.removed_at IS NULL)`
    : 's.project_id=$3 AND s.removed_at IS NULL'
  const { rows } = await c.query<{
    items: ProjectMaterialItem[]
    total: number
  }>(
    `WITH matches AS (SELECT ` +
      selection +
      `,v.title,v.document_id AS "documentId",v.version,v.digest,
          v.document_id::text||':'||lpad(v.version::text,10,'0') AS position
       FROM material_versions v JOIN material_documents d ON v.document_id=d.id ` +
      (candidates
        ? ''
        : 'JOIN project_material_shares s ON s.document_id=v.document_id AND s.version=v.version ') +
      `WHERE d.workspace_id=$1 AND d.owner_id=$2 AND v.team_id IS NULL AND ` +
      share +
      ` AND strpos(lower(v.title),lower($4))>0), page AS (
       SELECT * FROM matches WHERE $5::text IS NULL OR position>$5 ORDER BY position LIMIT $6
     ) SELECT (SELECT count(*)::int FROM matches) AS total, coalesce(jsonb_agg(to_jsonb(page)-'position' ORDER BY position),'[]'::jsonb) AS items FROM page`,
    [owner.workspace.id, owner.userId, project, q.q, q.cursor ?? null, q.limit + 1],
  )
  const { items, total } = rows[0]!,
    current = items.slice(0, q.limit)
  return {
    items: current,
    total,
    next:
      items.length > q.limit
        ? current.at(-1)!.documentId + ':' + String(current.at(-1)!.version).padStart(10, '0')
        : null,
  }
}

async function edit(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  project: string,
  input: ProjectMaterialChange,
) {
  const { expectedRevision, change } = input
  return commitProjectRequest(
    c,
    owner,
    input.requestId,
    { kind: 'project-materials', project, expectedRevision, change },
    async () => {
      const row = await projectRecord(c, owner, project, true)
      if (row.state === 'archived') throw new HttpError(409, 'project_archived')
      if (row.revision !== expectedRevision) throw new HttpError(409, 'project_changed')
      if (change.kind === 'remove') {
        const removed = await c.query(
          'UPDATE project_material_shares SET removed_at=clock_timestamp() WHERE id=$1 AND project_id=$2 AND removed_at IS NULL',
          [change.shareId, project],
        )
        if (!removed.rowCount) throw new HttpError(404, 'project_material_unavailable')
      } else if (change.kind === 'search') {
        const current = (
          await c.query<{ searchable: boolean }>(
            'SELECT searchable FROM project_material_shares WHERE id=$1 AND project_id=$2 AND removed_at IS NULL FOR UPDATE',
            [change.shareId, project],
          )
        ).rows[0]
        if (!current) throw new HttpError(404, 'project_material_unavailable')
        if (current.searchable === change.enabled)
          return { projectId: project, receipt: { id: project, revision: row.revision } }
        await c.query(
          'UPDATE project_material_shares SET searchable=$2,search_revision=search_revision+1 WHERE id=$1',
          [change.shareId, change.enabled],
        )
      } else {
        for (const ref of change.editions) {
          await ctx.materials.document(c, owner, ref.documentId)
          const edition = await ctx.materials.version(c, ref.documentId, ref.version)
          if (edition.teamId) throw new HttpError(404, 'original_material_not_found')
          if (edition.digest !== ref.digest) throw new HttpError(409, 'material_digest_changed')
          const created = await c.query(
            'INSERT INTO project_material_shares(project_id,document_id,version)VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [project, ref.documentId, ref.version],
          )
          if (!created.rowCount) throw new HttpError(409, 'project_material_already_shared')
        }
      }
      const revision = row.revision + 1
      await c.query('UPDATE projects SET revision=$2,updated_at=clock_timestamp() WHERE id=$1', [
        project,
        revision,
      ])
      await recordChange(
        c,
        owner,
        project,
        revision,
        'materials:' + change.kind,
        change.kind === 'add'
          ? change.editions.map((ref) => ref.documentId + ':' + ref.version).join(',')
          : change.shareId,
      )
      return { projectId: project, receipt: { id: project, revision } }
    },
  )
}

export function registerProjectMaterials(ctx: Context, assignments: ProjectAssignments) {
  const path = '/api/projects/:project/materials'
  for (const candidates of [false, true]) {
    ctx.http.route(
      ctx,
      'GET',
      path + (candidates ? '/candidates' : ''),
      async ({ request, url, params }) => {
        const owner = await ctx.identity.require(request),
          query = new URLSearchParams(url.searchParams)
        const actor = query.get('asEmployee')
        if (candidates && actor !== null) throw new HttpError(403, 'owner_required')
        query.delete('asEmployee')
        const parsed = pageQuery.safeParse(Object.fromEntries(query))
        if (!parsed.success) throw new HttpError(400, 'invalid_project_material_query')
        return ctx.database.transaction(async (c) => {
          const row = await authorizeReader(assignments, c, owner, params.project!, actor)
          if (parsed.data.revision !== undefined && parsed.data.revision !== row.revision)
            throw new HttpError(409, 'project_changed')
          return page(c, owner, params.project!, candidates, parsed.data)
        })
      },
    )
  }
  ctx.http.route(ctx, 'POST', path, async ({ request, url, params }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const input = projectMaterialChange.safeParse(await jsonBody(request, 96 * 1024))
    if (!input.success) throw new HttpError(422, 'invalid_project_material_change')
    return ctx.database.transaction((c) => edit(ctx, c, owner, params.project!, input.data))
  })
  ctx.http.route(ctx, 'GET', path + '/:share', async ({ request, url, params }) => {
    const owner = await ctx.identity.require(request)
    return ctx.database.transaction<ProjectMaterialContent>(async (c) => {
      const id = params.project!
      await authorizeReader(assignments, c, owner, id, url.searchParams.get('asEmployee'))
      const row = (
        await c.query<{ id: string; project_id: string; document_id: string; version: number }>(
          `SELECT s.id,s.project_id,s.document_id,s.version FROM project_material_shares s
           JOIN material_documents d ON d.id=s.document_id AND d.workspace_id=$3 AND d.owner_id=$4
           WHERE s.id::text=$1 AND s.project_id=$2 AND s.removed_at IS NULL FOR SHARE OF s`,
          [params.share, id, owner.workspace.id, owner.userId],
        )
      ).rows[0]
      if (!row) throw new HttpError(404, 'project_material_unavailable')
      const content = await ctx.materials.content(
        await ctx.materials.version(c, row.document_id, row.version),
      )
      return { ...content, projectId: row.project_id, shareId: row.id }
    })
  })
}
