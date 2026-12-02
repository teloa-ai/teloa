import type { Context } from 'cordis'
import {
  groupReaderQuery,
  updateProjectGroupLink,
  type GroupProjectLink,
  type ProjectGroupLink,
} from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import { requireGroupView } from '../groups/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { commitProjectRequest, projectRecord } from './store.ts'

export function mountProjectGroupLinks(ctx: Context) {
  const root = '/api/projects/:project/group-links'
  ctx.http.route(ctx, 'GET', root, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    return ctx.database.transaction(async (c) => {
      const project = await projectRecord(c, owner, params.project!)
      const { rows } = await c.query<ProjectGroupLink>(
        `SELECT g.id,g.name FROM project_group_links l JOIN discussion_groups g ON g.id=l.group_id
         WHERE l.project_id=$1 AND g.workspace_id=$2 AND g.owner_id=$3 ORDER BY g.name,g.id`,
        [project.id, owner.workspace.id, owner.userId],
      )
      return { projectId: project.id, groups: rows }
    })
  })
  ctx.http.route(ctx, 'POST', root, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const input = updateProjectGroupLink.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_project_group_link')
    const requestId = input.data.requestId.toLowerCase(),
      { groupId, linked } = input.data
    return ctx.database.transaction((c) =>
      commitProjectRequest(
        c,
        owner,
        requestId,
        {
          kind: 'project-group-link',
          project: params.project,
          groupId,
          linked,
        },
        async () => {
          const project = await projectRecord(c, owner, params.project!, true)
          if (project.state === 'archived') throw new HttpError(409, 'project_closed')
          await requireGroupView(c, owner, groupId, null)
          const args = [project.id, groupId]
          if (linked)
            await c.query(
              'INSERT INTO project_group_links(project_id,group_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
              args,
            )
          else
            await c.query(
              'DELETE FROM project_group_links WHERE project_id=$1 AND group_id=$2',
              args,
            )
          await appendWorkbenchChange(c, owner.workspace.id, {
            kind: 'projectChanged',
            projectId: project.id,
          })
          return {
            projectId: project.id,
            receipt: { projectId: project.id, groupId, linked, requestId },
          }
        },
      ),
    )
  })
  ctx.http.route(
    ctx,
    'GET',
    '/api/groups/:group/project-links',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      const input = groupReaderQuery.safeParse(Object.fromEntries(url.searchParams))
      if (!input.success) throw new HttpError(400, 'invalid_group_actor')
      const employee = input.data.asEmployee ?? null
      return ctx.database.transaction(async (c) => {
        const group = await requireGroupView(c, owner, params.group!, employee)
        const { rows } = await c.query<GroupProjectLink>(
          `SELECT p.id,p.title,p.state FROM project_group_links l JOIN projects p ON p.id=l.project_id
         WHERE l.group_id=$1 AND p.workspace_id=$2 AND p.owner_id=$3 AND ($4::uuid IS NULL OR EXISTS(
           SELECT 1 FROM project_members m JOIN team_employees e ON e.id=m.employee_id
           JOIN visible_teams t ON t.id=e.team_id AND t.workspace_id=p.workspace_id
           WHERE m.project_id=p.id AND m.employee_id=$4 AND e.status='active' AND e.retirement_request IS NULL
         )) ORDER BY p.title,p.id`,
          [group.id, owner.workspace.id, owner.userId, employee],
        )
        return { groupId: group.id, projects: rows }
      })
    },
  )
}
