import type { Context } from 'cordis'
import type { IncomingMessage } from 'node:http'
import { z } from 'zod'
import {
  assignProjectTask,
  confirmProjectMilestones,
  createProject,
  changeProject,
  projectDirectoryQuery,
  reviewProjectAdjustment,
  reviewMilestoneDelivery,
  submitMilestoneDelivery,
  submitProjectRetrospective,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { candidates, directory, projectDetail, readProjectCommand } from './store.ts'
import { editProject, releaseLeader, startProject } from './settings.ts'
import { registerProjectCreationReceipts } from './creation-source.ts'

import { registerProjectMaterials } from './materials.ts'
import { ProjectAssignments } from './tasks.ts'
import { memberInstructions, registerProjectBackground } from './background.ts'
import { registerProjectRules } from './rules.ts'
import { mountProjectRoster } from './roster.ts'
import { mountProjectConversationLinks } from './conversation-links.ts'
import { mountProjectApplicationConnections } from './application-connections.ts'
import { mountProjectGroupLinks } from './group-links.ts'
import { confirmMilestones, projectMilestones } from './milestones.ts'
import { decideAdjustment, projectAdjustment, projectAdjustments } from './adjustments.ts'
import {
  projectRetrospective,
  projectRetrospectiveHistory,
  writeProjectRetrospective,
} from './retrospectives.ts'
import {
  decideProjectMilestone,
  milestoneDelivery,
  milestoneDeliveryHistory,
  submitProjectMilestone,
} from './milestone-deliveries.ts'
export { submitProjectMilestone } from './milestone-deliveries.ts'
export { proposeAdjustment } from './adjustments.ts'
export { latestProjectRetrospective, writeProjectRetrospective } from './retrospectives.ts'
export { projectMilestones } from './milestones.ts'
export { retrospectiveAdoptionsPlugin } from './retrospective-adoptions.ts'
declare module 'cordis' {
  interface Context {
    projectAssignments: ProjectAssignments
    projectMemberInstructions: typeof memberInstructions
  }
}
export const projectsPlugin = {
  inject: ['database', 'http', 'identity', 'teams', 'teamAccess', 'assignments', 'materials'],
  apply(ctx: Context) {
    mountProjectRoster(ctx)
    mountProjectConversationLinks(ctx)
    mountProjectGroupLinks(ctx)
    mountProjectApplicationConnections(ctx)
    const assignments = new ProjectAssignments(ctx)
    ctx.set('projectAssignments', assignments)
    ctx.set('projectMemberInstructions', memberInstructions)
    registerProjectBackground(ctx)
    registerProjectCreationReceipts(ctx)
    registerProjectRules(ctx)
    registerProjectMaterials(ctx, assignments)
    ctx.on('employee-paused', releaseLeader)
    ctx.on('team-archived', async (c, owner, team) => {
      const leaders = await c.query<{ id: string }>(
        'SELECT DISTINCT p.leader_id AS id FROM projects p JOIN team_employees e ON e.id=p.leader_id WHERE p.workspace_id=$1 AND p.owner_id=$2 AND e.team_id=$3 ORDER BY p.leader_id',
        [owner.workspace.id, owner.userId, team],
      )
      for (const leader of leaders.rows) await releaseLeader(c, owner, leader.id)
    })
    const path = '/api/projects',
      project = path + '/:project'
    async function requireOwner(request: IncomingMessage, url: URL) {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      return owner
    }
    ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
      const owner = await requireOwner(request, url),
        q = projectDirectoryQuery.safeParse(Object.fromEntries(url.searchParams))
      if (!q.success) throw new HttpError(400, 'invalid_project_query')
      return ctx.database.transaction((c) => directory(c, owner, q.data))
    })
    ctx.http.route(ctx, 'GET', path + '/participants', async ({ request, url }) => {
      const owner = await requireOwner(request, url)
      return { employees: await ctx.database.transaction((c) => candidates(c, owner)) }
    })
    ctx.http.route(ctx, 'GET', path + '/requests/:id', async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      if (!z.uuid().safeParse(params.id).success)
        throw new HttpError(404, 'project_receipt_not_found')
      return ctx.database.transaction((c) => readProjectCommand(c, owner, params.id!))
    })
    ctx.http.route(ctx, 'POST', path, async ({ request, url }) => {
      const owner = await requireOwner(request, url),
        input = createProject.safeParse(await jsonBody(request, 192 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_project')
      return ctx.database.transaction((c) => startProject(c, owner, input.data))
    })
    ctx.http.route(ctx, 'GET', project, async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      return ctx.database.transaction((c) => projectDetail(c, owner, params.project!))
    })
    ctx.http.route(ctx, 'GET', project + '/milestones', async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      return ctx.database.transaction((c) => projectMilestones(c, owner, params.project!))
    })
    ctx.http.route(ctx, 'POST', project + '/milestones', async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      const input = confirmProjectMilestones.safeParse(await jsonBody(request, 1024 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_project_milestones')
      return ctx.database.transaction((c) =>
        confirmMilestones(c, owner, params.project!, input.data),
      )
    })
    const deliveryCollection = project + '/milestones/:milestone/deliveries'
    const delivery = project + '/milestone-deliveries/:delivery'
    const adjustments = project + '/adjustments'
    const adjustment = adjustments + '/:adjustment'
    const retrospectives = project + '/retrospectives'
    ctx.http.route(ctx, 'GET', retrospectives, async ({ request, params, url }) => {
      const owner = await requireOwner(request, url),
        cursor = url.searchParams.get('before')
      const before = cursor === null ? null : Number(cursor)
      if (before !== null && (!Number.isInteger(before) || before <= 0 || before > 2147483647))
        throw new HttpError(400, 'invalid_project_retrospective_cursor')
      return ctx.database.transaction((c) =>
        projectRetrospectiveHistory(c, owner, params.project!, before),
      )
    })
    ctx.http.route(
      ctx,
      'GET',
      retrospectives + '/:retrospective',
      async ({ request, params, url }) => {
        const owner = await requireOwner(request, url)
        return ctx.database.transaction((c) =>
          projectRetrospective(c, owner, params.project!, params.retrospective!),
        )
      },
    )
    ctx.http.route(ctx, 'POST', retrospectives, async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      const input = submitProjectRetrospective.safeParse(await jsonBody(request, 192 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_project_retrospective')
      return ctx.database.transaction((c) =>
        writeProjectRetrospective(
          c,
          owner,
          params.project!,
          { kind: 'owner', id: owner.userId },
          input.data,
        ),
      )
    })
    ctx.http.route(ctx, 'GET', adjustments, async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      const before = url.searchParams.get('before')
      if (before !== null && !z.uuid().safeParse(before).success)
        throw new HttpError(400, 'invalid_project_adjustment_cursor')
      return ctx.database.transaction((c) => projectAdjustments(c, owner, params.project!, before))
    })
    ctx.http.route(ctx, 'GET', adjustment, async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      return ctx.database.transaction((c) =>
        projectAdjustment(c, owner, params.project!, params.adjustment!),
      )
    })
    ctx.http.route(ctx, 'POST', adjustment + '/review', async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      const input = reviewProjectAdjustment.safeParse(await jsonBody(request, 64 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_project_adjustment_review')
      return ctx.database.transaction((c) =>
        decideAdjustment(c, owner, params.project!, params.adjustment!, input.data),
      )
    })
    ctx.http.route(ctx, 'GET', deliveryCollection, async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      const cursor = url.searchParams.get('before')
      const before = cursor === null ? null : Number(cursor)
      if (
        before !== null &&
        (!/^\d+$/.test(cursor!) || !Number.isInteger(before) || before <= 0 || before > 2147483647)
      )
        throw new HttpError(400, 'invalid_milestone_cursor')
      return ctx.database.transaction((c) =>
        milestoneDeliveryHistory(c, owner, params.project!, params.milestone!, before),
      )
    })
    ctx.http.route(ctx, 'POST', deliveryCollection, async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      const input = submitMilestoneDelivery.safeParse(await jsonBody(request, 1024 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_milestone_delivery')
      return ctx.database.transaction((c) =>
        submitProjectMilestone(
          c,
          owner,
          params.project!,
          params.milestone!,
          { kind: 'owner', id: owner.userId },
          input.data,
        ),
      )
    })
    ctx.http.route(ctx, 'GET', delivery, async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      return ctx.database.transaction((c) =>
        milestoneDelivery(c, owner, params.project!, params.delivery!),
      )
    })
    ctx.http.route(ctx, 'POST', delivery + '/review', async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      const input = reviewMilestoneDelivery.safeParse(await jsonBody(request, 64 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_milestone_review')
      return ctx.database.transaction((c) =>
        decideProjectMilestone(c, owner, params.project!, params.delivery!, input.data),
      )
    })
    ctx.http.route(
      ctx,
      'GET',
      project + '/tasks/receipts/:id',
      async ({ request, params, url }) => {
        const owner = await requireOwner(request, url)
        if (!z.uuid().safeParse(params.id).success)
          throw new HttpError(404, 'project_task_receipt_not_found')
        return ctx.database.transaction((c) =>
          assignments.receipt(c, owner, params.project!, params.id!),
        )
      },
    )
    ctx.http.route(ctx, 'POST', project + '/tasks', async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      const input = assignProjectTask.safeParse(await jsonBody(request, 96 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_project_task')
      return ctx.database.transaction((c) =>
        assignments.create(c, owner, params.project!, input.data),
      )
    })
    ctx.http.route(ctx, 'POST', project + '/changes', async ({ request, params, url }) => {
      const owner = await requireOwner(request, url),
        input = changeProject.safeParse(await jsonBody(request, 192 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_project_change')
      return ctx.database.transaction((c) => editProject(c, owner, params.project!, input.data))
    })
  },
}
