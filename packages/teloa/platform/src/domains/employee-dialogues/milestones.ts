import type { KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  canonicalJson,
  dialogueMilestonePath,
  projectMilestoneByteLimit,
  projectMilestoneResult,
  requestProof,
  sealScopedInput,
  sha256,
  signedProjectMilestoneCall,
  type Binding,
  type DialogueMilestoneRequest,
} from '@teloa/protocol/node'
import type { MilestoneDelivery } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import {
  latestProjectRetrospective,
  projectMilestones,
  proposeAdjustment,
  submitProjectMilestone,
  writeProjectRetrospective,
} from '../projects/index.ts'
import { authenticatedRun } from './input.ts'

async function milestoneRun(
  ctx: Context,
  c: PoolClient,
  id: string,
  digest: string,
  proof: string,
  binding?: Binding,
  readOnly = true,
) {
  // Writes acquire the project lock through the submission service after obtaining the request lock.
  const scope = await authenticatedRun(
    c,
    id,
    dialogueMilestonePath(id),
    digest,
    proof,
    binding,
    readOnly,
  )
  const { run, project } = scope
  const issued = (
    await c.query<{
      project_membership_id: string
      project_milestone_tools: boolean
      project_adjustment_tools: boolean
      project_retrospective_tools: boolean
    }>(
      'SELECT project_membership_id,project_milestone_tools,project_adjustment_tools,project_retrospective_tools FROM employee_dialogue_inputs WHERE execution_id=$1 AND (project_milestone_tools OR project_retrospective_tools)',
      [id],
    )
  ).rows[0]
  if (
    !project ||
    scope.person.retiring ||
    project.leaderId !== run.employee ||
    issued?.project_membership_id !== project.membership ||
    !ctx.nodes.supportsProjectMilestones(run.node)
  )
    throw new HttpError(403, 'milestone_leader_required')
  return {
    ...scope,
    project,
    canSubmitMilestone: issued.project_milestone_tools && project.state !== 'completed',
    canWriteRetrospective:
      issued.project_retrospective_tools &&
      project.state === 'completed' &&
      ctx.nodes.supportsProjectRetrospective(run.node),
    canProposeAdjustment:
      issued.project_adjustment_tools && ctx.nodes.supportsProjectAdjustments(run.node),
  }
}

async function issueMilestoneResult(
  ctx: Context,
  key: KeyObject,
  id: string,
  raw: unknown,
  proof: string,
  binding?: Binding,
  signal?: AbortSignal,
) {
  const parsed = signedProjectMilestoneCall.safeParse(raw)
  if (!parsed.success) throw new HttpError(403, 'employee_dialogue_proof_required')
  const input = parsed.data
  const { call } = input
  const digest = sha256(canonicalJson(input))
  return ctx.database.transaction(async (c) => {
    signal?.throwIfAborted()
    const { project, owner, run, canSubmitMilestone, canProposeAdjustment, canWriteRetrospective } =
      await milestoneRun(
        ctx,
        c,
        id,
        digest,
        proof,
        binding,
        call.kind === 'list' || call.kind === 'read-retrospective',
      )
    const isRetrospective =
      call.kind === 'read-retrospective' || call.kind === 'submit-retrospective'
    if (isRetrospective ? !canWriteRetrospective : !canSubmitMilestone)
      throw new HttpError(403, 'project_tool_unavailable')
    let result
    if (call.kind === 'read-retrospective') {
      result = {
        kind: 'retrospective',
        revision: project.revision,
        version: await latestProjectRetrospective(c, project.id),
      }
    } else if (call.kind === 'submit-retrospective') {
      const receipt = await writeProjectRetrospective(
        c,
        owner,
        project.id,
        { kind: 'employee', id: run.employee, membership: project.membership },
        call.retrospective,
        id,
      )
      result = { kind: 'retrospective-submitted', receipt }
    } else if (call.kind === 'list') {
      const plan = await projectMilestones(c, owner, project.id)
      const { rows } = await c.query<{
        id: string
        deliveryId: string
        version: number
        status: MilestoneDelivery['status']
      }>(
        `SELECT DISTINCT ON (milestone_id) milestone_id AS id,id AS "deliveryId",version,status FROM project_milestone_deliveries
         WHERE project_id=$1 ORDER BY milestone_id,version DESC`,
        [project.id],
      )
      const latest = new Map(rows.map((row) => [row.id, row]))
      result = {
        kind: 'milestones',
        revision: plan.revision,
        items: plan.milestones.map((stage) => {
          const prior = latest.get(stage.id)
          return {
            id: stage.id,
            title: stage.title,
            acceptance: stage.acceptance,
            final: stage.final,
            deliveryId: prior?.deliveryId ?? null,
            version: prior?.version ?? 0,
            status: prior?.status ?? 'missing',
          }
        }),
      }
    } else if (call.kind === 'propose-adjustment') {
      if (!canProposeAdjustment) throw new HttpError(403, 'project_adjustment_unavailable')
      const receipt = await proposeAdjustment(
        c,
        owner,
        project.id,
        { id: run.employee, membership: project.membership },
        call.adjustment,
        id,
      )
      result = { kind: 'adjustment-proposed', receipt }
    } else {
      const receipt = await submitProjectMilestone(
        c,
        owner,
        project.id,
        call.milestoneId,
        { kind: 'employee', id: run.employee },
        call.delivery,
        {
          executionId: id,
          async authorizeEvidence() {
            const membership = await c.query(
              'SELECT 1 FROM project_members WHERE project_id=$1 AND employee_id=$2 AND membership_id=$3',
              [project.id, run.employee, project.membership],
            )
            if (!membership.rowCount) throw new HttpError(403, 'milestone_leader_required')
            for (const { taskId, version } of call.delivery.reports) {
              const { rows } = await c.query<{ team: string }>(
                `SELECT a.team_id AS team FROM work_assignments a JOIN work_briefs b ON b.id=a.brief_id AND b.team_id=a.team_id
               WHERE a.task_id=$1 AND b.project_id=$2`,
                [taskId, project.id],
              )
              if (!rows[0]) throw new HttpError(404, 'milestone_report_not_found')
              const task = await ctx.workDeliveries.task(
                c,
                owner,
                rows[0].team,
                taskId,
                run.employee,
              )
              await ctx.workDeliveries.detail(c, owner, task, run.employee, version)
            }
          },
        },
      )
      result = { kind: 'submitted', receipt }
    }
    signal?.throwIfAborted()
    const sealed = await sealScopedInput(
      input.key,
      projectMilestoneResult,
      projectMilestoneResult.parse(result),
    )
    return {
      sealed,
      proof: requestProof(key, run.token, 'RESPONSE', dialogueMilestonePath(id), sha256(sealed)),
    }
  })
}

export async function serveDialogueMilestone(
  ctx: Context,
  key: KeyObject | undefined,
  id: string,
  request: IncomingMessage,
) {
  const proof = request.headers['x-teloa-proof']
  if (!key || typeof proof !== 'string')
    throw new HttpError(403, 'employee_dialogue_proof_required')
  return issueMilestoneResult(
    ctx,
    key,
    id,
    await jsonBody(request, projectMilestoneByteLimit),
    proof,
  )
}

export async function receiveDialogueMilestone(
  ctx: Context,
  key: KeyObject,
  frame: DialogueMilestoneRequest,
  binding: Binding,
  readBody: () => Promise<Buffer>,
  signal: AbortSignal,
) {
  const { executionId, digest, proof } = frame
  await ctx.database.transaction((c) => milestoneRun(ctx, c, executionId, digest, proof, binding))
  const raw: unknown = JSON.parse((await readBody()).toString('utf8'))
  return issueMilestoneResult(ctx, key, executionId, raw, proof, binding, signal)
}
