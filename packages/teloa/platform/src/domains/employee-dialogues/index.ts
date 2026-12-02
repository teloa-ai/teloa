import {
  applicationConnectionOptions,
  requireApplicationConnectionChoices,
} from '../team-access/index.ts'
import type { KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { TeamScope } from '../teams/index.ts'
import { assistantMessageInput, openEmployeeDialogue } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { executionPlaceFor, selection } from '../environments/index.ts'
import { activeMember, dialogue, openDialogue } from './store.ts'
import { registerDialogueMaterialSources } from './sources.ts'
import { registerDialogueMaterialEdits } from './edited-materials.ts'
import { registerDialogueProjectCards } from './project-cards.ts'
import { issueEmployeeInput, serveInput } from './input.ts'
import { receiveListeningMaterial, serveDialogueMaterials } from './materials.ts'
import { dialogueMilestonePath } from '@teloa/protocol/node'
import { receiveDialogueMilestone, serveDialogueMilestone } from './milestones.ts'

export const employeeDialoguesPlugin = {
  inject: [
    'http',
    'identity',
    'database',
    'nodes',
    'executions',
    'memories',
    'projectMemberInstructions',
    'profiles',
    'teamAccess',
    'credentials',
    'materials',
    'workDeliveries',
  ],
  apply(ctx: Context, options: { key?: KeyObject }) {
    registerDialogueMaterialSources(ctx)
    registerDialogueMaterialEdits(ctx)
    registerDialogueProjectCards(ctx)
    ctx.http.route(
      ctx,
      'GET',
      '/conversations/:id/application-connections',
      async ({ request, url, params }) => {
        const owner = await ctx.identity.requireOwnerView(request, url)
        return ctx.database.transaction(async (c) => {
          const actor = await dialogue(c, owner, params.id!)
          await activeMember(c, owner, actor.team, actor.employee, actor.project)
          const options = await applicationConnectionOptions(
            c,
            owner,
            actor.team,
            actor.employee,
            actor.project ?? undefined,
          )
          return { conversationId: params.id!, options }
        })
      },
    )
    const key = options.key
    if (key)
      ctx.nodes.registerEmployeeDialogue(
        ctx,
        (id, recipient, proof, binding) =>
          issueEmployeeInput(ctx, key, id, recipient, proof, binding),
        (frame, binding, readBody, signal) =>
          receiveListeningMaterial(ctx, key, frame, binding, readBody, signal),
        (frame, binding, readBody, signal) =>
          receiveDialogueMilestone(ctx, key, frame, binding, readBody, signal),
      )
    ctx.http.route(
      ctx,
      'POST',
      '/api/teams/:team/employees/:employee/dialogues',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
        const input = openEmployeeDialogue.safeParse(await jsonBody(request))
        if (!input.success) throw new HttpError(422, 'invalid_employee_dialogue')
        return ctx.database.transaction((c) =>
          openDialogue(c, owner, params.team!, params.employee!, input.data),
        )
      },
    )
    ctx.http.route(ctx, 'POST', '/node/employee-dialogues/:id/input', ({ request, params }) =>
      serveInput(ctx, options.key, params.id!, request),
    )
    ctx.http.route(ctx, 'POST', '/node/employee-dialogues/:id/materials', ({ request, params }) =>
      serveDialogueMaterials(ctx, options.key, params.id!, request),
    )
    ctx.http.route(ctx, 'POST', dialogueMilestonePath(':id'), ({ request, params }) =>
      serveDialogueMilestone(ctx, options.key, params.id!, request),
    )
  },
}

export async function employeeAssignmentTarget(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  id: string,
) {
  const actor = await dialogue(client, owner, id)
  await requireDialogueAssignee(ctx, client, owner, actor.team, actor.employee, actor.project)
  return actor
}

export async function requireDialogueAssignee(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  team: string,
  employee: string,
  projectId: string | null,
) {
  const { project } = await activeMember(client, owner, team, employee, projectId)
  if (project?.state === 'completed') throw new HttpError(409, 'project_closed')
  await ctx.teamAccess.employeeAccounts(client, owner, team, employee)
}

export async function startEmployeeDialogue(
  ctx: Context,
  owner: TeamScope,
  id: string,
  input: ReturnType<typeof assistantMessageInput.parse>,
  verifyDrafts: (client: PoolClient) => Promise<void>,
) {
  const member = await ctx.database.transaction((c) => dialogue(c, owner, id))
  const run = await ctx.executions.start(
    owner,
    id,
    input.requestId,
    input.text,
    input.environmentId ?? null,
    input.contextRevision ?? null,
    async (c) => {
      await verifyDrafts(c)
      const target = await dialogue(c, owner, id),
        stored = await selection(c, owner, id)
      if (target.project)
        await ctx.projectMemberInstructions(c, owner, target.project, target.employee, 'dialogue')
      if (input.contextRevision !== undefined && input.contextRevision !== stored.revision)
        throw new HttpError(409, 'context_revision_changed')
      if (input.environmentId && input.environmentId !== target.environment)
        throw new HttpError(409, 'employee_environment_fixed')
      const binding = await ctx.nodes.registry.boundTarget(
        c,
        owner,
        target.environment,
        target.team,
      )
      if (!ctx.nodes.online(binding.nodeId)) throw new HttpError(503, 'node_offline')
      if (input.attachments?.length && !ctx.nodes.supportsConversationAttachments(binding.nodeId))
        throw new HttpError(409, 'node_attachment_capability_required')
      if (!ctx.nodes.supportsEmployeeDialogue(binding.nodeId))
        throw new HttpError(409, 'node_employee_dialogue_capability_required')
      return {
        target: binding,
        reportWorkingFiles: ctx.nodes.supportsReplyWorkingFiles(binding.nodeId),
        place: await executionPlaceFor(
          c,
          owner,
          id,
          binding,
          target.team,
          ctx.nodes.supportsWorkspace(binding.nodeId),
        ),
      }
    },
    (node) => ctx.nodes.supportsModelAttempts(node),
    {
      kind: 'employee',
      employeeId: member.employee,
      pinRole: async (c, execution) => {
        const chosen = input.applicationConnections ?? []
        await requireApplicationConnectionChoices(c, owner, member.team, member.employee, chosen)
        await c.query(
          `INSERT INTO dialogue_application_connections(execution_id,application_id,connection_id,explicit)
          SELECT $1,application_id,connection_id,false FROM project_application_connections WHERE project_id=$2 AND team_id=$3`,
          [execution, member.project, member.team],
        )
        for (const choice of chosen)
          await c.query(
            `INSERT INTO dialogue_application_connections(execution_id,application_id,connection_id,explicit)
            VALUES($1,$2,$3,true) ON CONFLICT(execution_id,application_id) DO UPDATE SET connection_id=EXCLUDED.connection_id,explicit=true`,
            [execution, choice.applicationId, choice.connectionId],
          )
        const role = await ctx.employeeProfiles.forWork(c, owner, member.team, member.employee)
        await c.query('INSERT INTO employee_dialogue_roles(execution_id,role) VALUES($1,$2)', [
          execution,
          role,
        ])
      },
      authorize: async (c) => {
        await dialogue(c, owner, id)
      },
      model: async (c) => {
        await activeMember(c, owner, member.team, member.employee, member.project)
        return (await ctx.teamAccess.employeeAccounts(c, owner, member.team, member.employee))
          .modelId
      },
    },
    input.attachments,
    undefined,
    { taskDraftIds: input.taskDraftIds, applicationConnections: input.applicationConnections },
  )
  await ctx.nodes.dispatch(run.nodeId, run.executionId)
  return run
}

export { requireActiveParent } from './store.ts'
export { openDialogue } from './store.ts'
