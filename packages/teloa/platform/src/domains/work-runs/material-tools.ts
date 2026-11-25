import type { KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  canonicalJson,
  materialToolResult,
  requestProof,
  sealScopedInput,
  sha256,
  signedMaterialCall,
  type MaterialToolResult,
} from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import {
  requireMaterialAccess,
  readEmployeeMaterial,
  executionMaterialReferences,
  teamMaterialVersion,
} from '../materials/index.ts'
import { issuedToolTurn } from './tool-access.ts'

export async function serveMaterialCall(
  ctx: Context,
  key: KeyObject | undefined,
  id: string,
  request: IncomingMessage,
) {
  const input = signedMaterialCall.safeParse(await jsonBody(request, 3 * 1024 * 1024)),
    proof = request.headers['x-teloa-proof']
  if (!input.success || typeof proof !== 'string' || !key)
    throw new HttpError(403, 'turn_proof_required')
  const { call, callId } = input.data,
    path = '/node/turns/' + id + '/materials',
    digest = sha256(canonicalJson(input.data))
  async function authorize(c: PoolClient) {
    const { row, owner, task } = await issuedToolTurn(ctx, c, id, path, digest, proof as string)
    if (!row.material_tools) throw new HttpError(403, 'turn_proof_rejected')
    if (call.kind === 'revise') {
      if (row.purpose !== 'submit' || !row.material_edit)
        throw new HttpError(403, 'material_edit_not_allowed')
      await requireMaterialAccess(c, owner, row.team_id, row.employee_id, call.documentId, true)
      // A lost write receipt can be retried after the team head has advanced. Recheck the
      // employee's live edit grant above; MaterialStore binds the receipt to the full request.
      const completed = !!(
        await c.query(
          'SELECT 1 FROM material_write_requests WHERE workspace_id=$1 AND request_id=$2 AND document_id=$3 AND version IS NOT NULL',
          [row.workspace_id, callId, call.documentId],
        )
      ).rowCount
      const version = completed
        ? await ctx.materials.version(c, call.documentId, call.version)
        : await teamMaterialVersion(
            ctx.materials,
            c,
            owner,
            row.team_id,
            call.documentId,
            call.version,
            row.employee_id,
          )
      if (version.teamId && version.teamId !== row.team_id)
        throw new HttpError(404, 'team_material_not_found')
      if (version.digest !== call.digest) throw new HttpError(409, 'material_digest_changed')
    }
    return { row, owner, task }
  }
  const admission = await ctx.database.transaction(async (c) => {
    const { row, owner, task } = await authorize(c)
    const project =
      row.project_membership_id && task.brief?.kind === 'project' ? task.brief.projectId : null
    let result: MaterialToolResult | undefined
    if (call.kind === 'references') {
      const page = await executionMaterialReferences(
        c,
        owner,
        project,
        row.team_id,
        row.employee_id,
        task,
        call.after ?? null,
      )
      result = {
        kind: 'references',
        items: page.items.map(({ documentId, version, title, digest }) => ({
          documentId,
          version,
          title,
          digest,
        })),
        next: page.next,
      }
    }
    if (call.kind === 'list' || call.kind === 'search' || call.kind === 'read')
      result = await readEmployeeMaterial(
        ctx.materials,
        c,
        owner,
        row.team_id,
        row.employee_id,
        task.taskId,
        call,
        undefined,
        project,
      )
    if (call.kind === 'read') {
      await c.query(
        'INSERT INTO work_material_reads(turn_id,task_id,document_id,version,passage_offset)VALUES($1,$2,$3,$4,$5)ON CONFLICT DO NOTHING',
        [id, task.taskId, call.documentId, call.version, call.offset],
      )
    }
    return { owner, row, result }
  })
  let result = admission.result
  if (call.kind === 'revise') {
    const saved = await ctx.materials.write(
      admission.owner,
      call.documentId,
      {
        requestId: callId,
        expectedVersion: call.version,
        title: call.title,
        format: call.format,
        body: call.body,
      },
      {
        team: admission.row.team_id,
        employee: admission.row.employee_id,
        turn: id,
        authorize: async (c) => {
          await authorize(c)
        },
      },
    )
    result = { kind: 'saved', ...saved }
  }
  if (!result) throw new HttpError(422, 'invalid_material_call')
  const sealed = await sealScopedInput(input.data.key, materialToolResult, result)
  return { sealed, proof: requestProof(key, admission.row.token, 'RESPONSE', path, sha256(sealed)) }
}
