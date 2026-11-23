import type { KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  canonicalJson,
  checkRequestProof,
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
  searchTeamMaterials,
  taskMaterials,
  teamMaterialVersion,
  teamMaterials,
} from '../materials/index.ts'
import type { TurnState } from '../work-queue/index.ts'
import { turnScope } from './inputs.ts'

type IssuedTurn = TurnState & { owner: string; token: string; public_key: string }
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
    const row = (
      await c.query<IssuedTurn>(
        `SELECT u.*,n.owner_id AS owner,n.public_key,cmd.id AS token FROM work_turns u
      JOIN node_bindings n ON n.node_id=u.node_id AND n.team_id=u.team_id AND u.workspace_id=n.workspace_id AND n.revoked_at IS NULL
      JOIN workspaces w ON w.id=u.workspace_id AND NOT w.background_paused JOIN execution_commands cmd ON cmd.execution_id=u.execution_id
      WHERE u.id::text=$1 AND u.status='running' AND u.issued_at IS NOT NULL AND u.material_tools AND u.stop_requested_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM work_handoff_holds h WHERE h.source_task=u.task_id) FOR SHARE OF u,n,w`,
        [id],
      )
    ).rows[0]
    if (
      !row ||
      !checkRequestProof(row.public_key, row.token, 'POST', path, digest, proof as string)
    )
      throw new HttpError(403, 'turn_proof_rejected')
    const owner = { userId: row.owner, workspace: { id: row.workspace_id } }
    const { task } = await turnScope(ctx, c, owner, row)
    if (call.kind === 'revise') {
      if (row.purpose !== 'submit' || !row.material_edit)
        throw new HttpError(403, 'material_edit_not_allowed')
      await requireMaterialAccess(c, owner, row.team_id, row.employee_id, call.documentId, true)
    }
    if (call.kind === 'read' || call.kind === 'revise') {
      // A lost write receipt can be retried after the team head has advanced. Recheck the
      // employee's live edit grant above; MaterialStore binds the receipt to the full request.
      const completed =
        call.kind === 'revise' &&
        !!(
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
            call.kind === 'read' ? task.taskId : null,
          )
      if (version.teamId && version.teamId !== row.team_id)
        throw new HttpError(404, 'team_material_not_found')
      if (version.digest !== call.digest) throw new HttpError(409, 'material_digest_changed')
    }
    return { row, owner, task }
  }
  const admission = await ctx.database.transaction(async (c) => {
    const { row, owner, task } = await authorize(c)
    let result: MaterialToolResult | undefined
    if (call.kind === 'references') {
      const page = await taskMaterials(
        c,
        owner,
        task,
        row.team_id,
        row.employee_id,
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
    if (call.kind === 'list' || call.kind === 'search') {
      const page =
        call.kind === 'list'
          ? await teamMaterials(c, owner, row.team_id, call.after ?? null, row.employee_id)
          : await searchTeamMaterials(
              c,
              owner,
              row.team_id,
              call.query,
              call.after ?? null,
              row.employee_id,
            )
      const items = page.items.slice(0, 32).map((v) => ({
        documentId: v.documentId,
        version: v.version,
        title: v.title,
        digest: v.digest,
        ...('excerpt' in v ? { excerpt: v.excerpt } : {}),
      }))
      result = {
        kind: 'list',
        items,
        next: page.items.length > 32 ? items.at(-1)!.documentId : page.next,
      }
    }
    if (call.kind === 'read') {
      const version = await ctx.materials.content(
        await teamMaterialVersion(
          ctx.materials,
          c,
          owner,
          row.team_id,
          call.documentId,
          call.version,
          row.employee_id,
          task.taskId,
        ),
      )
      const chars = Array.from(version.body)
      if (call.offset > chars.length) throw new HttpError(422, 'material_offset_invalid')
      const end = Math.min(chars.length, call.offset + 4096)
      result = {
        kind: 'passage',
        documentId: call.documentId,
        version: call.version,
        digest: call.digest,
        title: version.title,
        offset: call.offset,
        text: chars.slice(call.offset, end).join(''),
        next: end < chars.length ? end : null,
      }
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
