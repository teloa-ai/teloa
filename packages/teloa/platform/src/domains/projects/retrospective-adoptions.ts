import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  adoptProjectRetrospective,
  retrospectiveAdoptionReceipt,
  type AdoptProjectRetrospective,
  type ProjectRetrospective,
  type RetrospectiveAdoption,
  type RetrospectiveAdoptionReceipt,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { teamUse } from '../materials/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { projectRetrospective } from './retrospectives.ts'
import { commitProjectRequest, projectRecord, readProjectCommand } from './store.ts'

async function requireDestination(
  c: PoolClient,
  owner: TeamScope,
  projectId: string,
  destination: AdoptProjectRetrospective['destination'],
) {
  const employee = destination.kind === 'employee' ? destination.id : null
  const team = destination.kind === 'team' ? destination.id : null
  const participant = await c.query(
    `SELECT 1 FROM project_members m JOIN team_employees e ON e.id=m.employee_id
     JOIN visible_teams t ON t.id=e.team_id WHERE m.project_id=$1 AND t.workspace_id=$2
       AND NOT t.is_example AND t.archived_at IS NULL
       AND (($3::uuid IS NOT NULL AND e.id=$3 AND e.status='active' AND e.retirement_request IS NULL)
         OR t.id=$4)
     ORDER BY e.id LIMIT 1 FOR SHARE OF t,e`,
    [projectId, owner.workspace.id, employee, team],
  )
  const project = await projectRecord(c, owner, projectId, true)
  if (project.state !== 'completed')
    throw new HttpError(409, 'project_retrospective_requires_completion')
  if (!participant.rowCount) throw new HttpError(404, 'retrospective_destination_unavailable')
  // Membership may have changed between locking the employee and locking the project.
  const active = await c.query(
    `SELECT 1 FROM project_members m JOIN team_employees e ON e.id=m.employee_id
      WHERE m.project_id=$1 AND (e.id=$2 OR e.team_id=$3)`,
    [projectId, employee, team],
  )
  if (!active.rowCount) throw new HttpError(404, 'retrospective_destination_unavailable')
}

async function reserve(
  c: PoolClient,
  owner: TeamScope,
  source: ProjectRetrospective,
  { destination, section, title }: Omit<AdoptProjectRetrospective, 'requestId'>,
) {
  await requireDestination(c, owner, source.projectId, destination)
  const id = randomUUID()
  const { rows } = await c.query<{ createdAt: Date }>(
    `INSERT INTO project_retrospective_adoptions(id,retrospective_id,section,destination_kind,destination_id,title)
     VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING created_at AS "createdAt"`,
    [id, source.id, section, destination.kind, destination.id, title],
  )
  if (!rows[0]) throw new HttpError(409, 'retrospective_section_already_adopted')
  return { id, destination, section, title, createdAt: rows[0].createdAt.toISOString() }
}

async function adopt(
  ctx: Context,
  owner: TeamScope,
  source: ProjectRetrospective,
  { requestId, ...fields }: AdoptProjectRetrospective,
) {
  const operation = {
    kind: 'adopt-retrospective',
    projectId: source.projectId,
    retrospectiveId: source.id,
    ...fields,
  }
  const commit = (c: PoolClient, write: (id: string) => Promise<string>) =>
    commitProjectRequest<RetrospectiveAdoptionReceipt>(c, owner, requestId, operation, async () => {
      const adoption = await reserve(c, owner, source, fields)
      const resultId = await write(adoption.id)
      await c.query('UPDATE project_retrospective_adoptions SET result_id=$2 WHERE id=$1', [
        adoption.id,
        resultId,
      ])
      return {
        projectId: source.projectId,
        receipt: {
          id: source.projectId,
          revision: source.projectRevision,
          retrospectiveId: source.id,
          version: source.version,
          adoption: { ...adoption, resultId },
        },
      }
    })

  const { destination, section, title } = fields
  const body = source.content[section]
  if (destination.kind === 'employee')
    return ctx.database.transaction((c) =>
      commit(c, async (adoptionId) => {
        const saved = await ctx.memories.create(
          c,
          owner,
          { kind: 'employee', id: destination.id },
          {
            requestId,
            title,
            body,
            evidence: [[{ kind: 'project-retrospective', adoptionId }]],
          },
        )
        return saved.id
      }),
    )

  await ctx.materials.write(
    owner,
    null,
    {
      requestId,
      title,
      body,
      format: 'markdown',
      source: {
        kind: 'project-retrospective',
        projectId: source.projectId,
        retrospectiveId: source.id,
        section,
      },
    },
    undefined,
    undefined,
    {
      teamId: destination.id,
      authorize: (c) => requireDestination(c, owner, source.projectId, destination),
      async save(c, result) {
        await commit(c, async () => {
          await teamUse(c, owner, ctx.materials, result.documentId, destination.id, {
            expectedRevision: 0,
            use: { mode: 'fixed', version: result.version, searchable: false },
          })
          return result.documentId
        })
      },
    },
  )
  const saved = await ctx.database.transaction((c) => readProjectCommand(c, owner, requestId))
  return retrospectiveAdoptionReceipt.parse({
    id: saved.id,
    revision: saved.revision,
    retrospectiveId: saved.retrospectiveId,
    version: saved.version,
    adoption: saved.adoption,
  })
}

export const retrospectiveAdoptionsPlugin = {
  inject: ['database', 'http', 'identity', 'materials', 'memories'],
  apply(ctx: Context) {
    const path = '/api/projects/:project/retrospectives/:retrospective/adoptions'
    ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      return ctx.database.transaction(async (c) => {
        const source = await projectRetrospective(c, owner, params.project!, params.retrospective!)
        const { rows } = await c.query<RetrospectiveAdoption>(
          `SELECT id,section,title,result_id AS "resultId",created_at AS "createdAt",
                   jsonb_build_object('kind',destination_kind,'id',destination_id) AS destination
             FROM project_retrospective_adoptions WHERE retrospective_id=$1 AND result_id IS NOT NULL
             ORDER BY created_at,id`,
          [source.id],
        )
        return rows
      })
    })
    ctx.http.route(ctx, 'POST', path, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const input = adoptProjectRetrospective.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_retrospective_adoption')
      const source = await ctx.database.transaction((c) =>
        projectRetrospective(c, owner, params.project!, params.retrospective!),
      )
      return adopt(ctx, owner, source, input.data)
    })
  },
}
