import type { Context } from 'cordis'
import type { KeyObject } from 'node:crypto'
import { controlAssignment, workBudget, workCapacity } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { TeamWorkRuns } from './service.ts'
import { changeTaskMaterial, fixedMaterialRef } from '@teloa/protocol'
import {
  setTaskMaterial,
  taskMaterials,
  taskMaterialState,
  teamMaterialVersion,
} from '../materials/index.ts'
import { receiveWorkMaterial, serveMaterialCall } from './material-tools.ts'
import { taskToolPath, taskToolResources } from '@teloa/protocol/node'
import { handoffFileReader } from './handoff-files.ts'
import { receiveTaskTool, serveTaskTool } from './task-tools.ts'
import { answerSkillAuthority, skillProgramFileReader } from './skill-permits.ts'
import { localSchemaReader } from './local-mcp-permits.ts'
import { templateSkills } from '../resources/index.ts'
import { WorkControls } from './controls.ts'
import { registerDeliveryReceipt } from '../deliveries/index.ts'
import { refreshWorkerAvailability } from '../work-queue/index.ts'
export const workRunsPlugin = {
  inject: {
    database: { required: true },
    workspaceModels: { required: true },
    profiles: { required: true },
    materials: { required: true },
    files: { required: true },
    memories: { required: true },
    projectMemberInstructions: { required: true },
    workDeliveries: { required: true },
    assignments: { required: true },
    workActions: { required: true },
    teamAccess: { required: true },
    businessRecords: { required: true },
    recordVisibility: { required: true },
    recordChanges: { required: true },
    teamResources: { required: true },
    evidence: { required: true },
    groups: { required: true },
    handoffAccess: { required: true },
    handoffDelegation: { required: true },
    credentials: { required: true },
    applicationOAuth: { required: true },
    http: { required: true },
    identity: { required: true },
    nodes: { required: false },
  },
  apply(ctx: Context, options: { key?: KeyObject }) {
    const runs = new TeamWorkRuns(ctx, options.key),
      control = new WorkControls(ctx)
    let active = false,
      disposed = false
    const pump = async () => {
      if (active || disposed || !ctx.database.ready) return
      active = true
      try {
        const online = ctx.nodes?.onlineWorkers() ?? []
        await refreshWorkerAvailability(ctx.database, online)
        for (let i = 0; i < 12 && !disposed; i++) {
          const completed = await runs.finish()
          const prepared = await runs.prepare(online)
          if (!completed && !prepared) break
        }
      } catch {
        if (!disposed)
          console.error(
            'Team execution queue is unavailable. The recorded turn can be checked again.',
          )
      } finally {
        active = false
      }
    }
    const timer = setInterval(() => void pump(), 350).unref()
    ctx.on('dispose', () => {
      disposed = true
      clearInterval(timer)
    })
    for (const resource of taskToolResources)
      ctx.http.route(ctx, 'POST', taskToolPath(':id', resource), ({ request, params }) =>
        serveTaskTool(ctx, options.key, params.id!, resource, request),
      )
    ctx.http.route(ctx, 'POST', '/node/turns/:id/materials', ({ request, params }) =>
      serveMaterialCall(ctx, options.key, params.id!, request),
    )
    ctx.http.route(ctx, 'POST', '/node/turns/:id/input', async ({ params, request }) =>
      runs.input(params.id!, await jsonBody(request), request.headers['x-teloa-proof']),
    )
    if (options.key) {
      const key = options.key
      ctx.files.registerHandoffFileReader(ctx, handoffFileReader(ctx))
      ctx.files.registerProgramFileReader(ctx, skillProgramFileReader(ctx))
      ctx.files.registerSchemaFileReader(ctx, localSchemaReader(ctx))
      ctx.nodes?.skillAuthority.register(
        ctx,
        (binding, request, environmentCredentials, scriptApplications) =>
          answerSkillAuthority(
            ctx,
            key,
            binding,
            request,
            environmentCredentials,
            scriptApplications,
          ),
      )
      ctx.nodes?.registerAssignedInput(
        ctx,
        (id, recipient, proof, binding) => runs.input(id, recipient, proof, binding),
        (request, binding, read, signal) =>
          receiveWorkMaterial(ctx, key, request, binding, read, signal),
        (request, binding, read, signal) =>
          receiveTaskTool(ctx, key, request, binding, read, signal),
      )
    }
    const route = '/api/teams/:team/assignments/:task'
    registerDeliveryReceipt(ctx, ctx.workDeliveries, route + '/control', 'control')
    ctx.http.route(ctx, 'GET', route + '/skills', async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction(async (client) => {
        const task = await ctx.workDeliveries.task(client, owner, params.team!, params.task!, null)
        if (!task.templateVersionId) return { items: [], unavailable: [], needsNodeUpdate: false }
        const { items, unavailable } = await templateSkills(
          client,
          task.teamId,
          task.templateVersionId,
        )
        const latest =
          task.state === 'blocked'
            ? (
                await client.query<{ reason: string | null }>(
                  'SELECT reason FROM work_turns WHERE task_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1',
                  [task.taskId],
                )
              ).rows[0]
            : undefined
        return {
          items,
          unavailable,
          needsNodeUpdate: latest?.reason === 'task_skill_reader_required',
        }
      })
    })
    ctx.http.route(ctx, 'GET', '/api/work-capacity', async ({ request }) =>
      control.capacity(await ctx.identity.require(request)),
    )
    ctx.http.route(ctx, 'PUT', '/api/work-capacity', async ({ request }) => {
      const owner = await ctx.identity.require(request),
        input = workCapacity.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_work_capacity')
      return control.capacity(owner, input.data)
    })
    ctx.http.route(ctx, 'GET', route + '/materials', async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request),
        actor = url.searchParams.get('asEmployee'),
        after = url.searchParams.get('after')
      if (after !== null && !/^[0-9a-f-]{36}:[0-9]{10}$/.test(after))
        throw new HttpError(400, 'invalid_material_cursor')
      return ctx.database.transaction(async (c) => {
        const task = await ctx.workDeliveries.task(c, owner, params.team!, params.task!, actor)
        const handoff =
          actor && task.brief?.kind === 'handoff'
            ? await ctx.handoffAccess.record(c, owner, task.brief.id)
            : null
        const team = handoff && actor === handoff.senderId ? handoff.sourceTeam : task.teamId
        return taskMaterials(c, owner, task, team, actor, after)
      })
    })
    ctx.http.route(
      ctx,
      'GET',
      route + '/materials/:doc/versions/:version',
      async ({ request, params }) => {
        const owner = await ctx.identity.require(request)
        const target = fixedMaterialRef
          .pick({ documentId: true, version: true })
          .safeParse({ documentId: params.doc, version: Number(params.version) })
        if (!target.success) throw new HttpError(422, 'invalid_material_reference')
        return ctx.database.transaction(async (c) => {
          const task = await ctx.workDeliveries.task(c, owner, params.team!, params.task!, null)
          const { documentId, version } = target.data
          await teamMaterialVersion(
            ctx.materials,
            c,
            owner,
            task.teamId,
            documentId,
            version,
            task.employeeId,
          )
          return taskMaterialState(c, task.taskId, documentId, version)
        })
      },
    )
    ctx.http.route(
      ctx,
      'GET',
      route + '/materials/:doc/versions/:version/content',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request),
          employee = url.searchParams.get('asEmployee')
        const target = fixedMaterialRef
          .pick({ documentId: true, version: true })
          .safeParse({ documentId: params.doc, version: Number(params.version) })
        if (!target.success) throw new HttpError(422, 'invalid_material_reference')
        return ctx.database.transaction(async (c) => {
          const task = await ctx.workDeliveries.task(c, owner, params.team!, params.task!, employee)
          const { documentId, version } = target.data
          if (!(await taskMaterialState(c, task.taskId, documentId, version)).active)
            throw new HttpError(404, 'task_material_not_found')
          const handoff =
            employee && task.brief?.kind === 'handoff'
              ? await ctx.handoffAccess.record(c, owner, task.brief.id)
              : null
          const team = handoff && employee === handoff.senderId ? handoff.sourceTeam : task.teamId
          const row = await teamMaterialVersion(
            ctx.materials,
            c,
            owner,
            team,
            documentId,
            version,
            employee,
            { taskId: task.taskId },
          )
          return ctx.materials.content(row)
        })
      },
    )
    ctx.http.route(ctx, 'PUT', route + '/materials', async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        input = changeTaskMaterial.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_material_reference')
      return ctx.database.transaction(async (c) =>
        setTaskMaterial(
          ctx,
          c,
          owner,
          await ctx.workDeliveries.task(c, owner, params.team!, params.task!, null, true),
          input.data,
          input.data.active,
          input.data.expectedRevision,
        ),
      )
    })
    ctx.http.route(ctx, 'GET', route + '/runs', async ({ request, params }) =>
      control.runs(await ctx.identity.require(request), params.team!, params.task!),
    )
    ctx.http.route(ctx, 'PUT', route + '/budget', async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        input = workBudget.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_work_budget')
      return control.runs(owner, params.team!, params.task!, input.data)
    })
    ctx.http.route(ctx, 'POST', route + '/control', async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        input = controlAssignment.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_work_control')
      return control.control(owner, params.team!, params.task!, input.data)
    })
  },
}
