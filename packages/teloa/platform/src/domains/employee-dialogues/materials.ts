import type { KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  canonicalJson,
  dialogueMaterialByteLimit,
  dialogueMaterialPath,
  materialToolResult,
  requestProof,
  sealScopedInput,
  sha256,
  signedMaterialCall,
  type MaterialToolResult,
  type Binding,
  type DialogueMaterialRequest,
} from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import {
  executionMaterialReferences,
  readEmployeeMaterial,
  requireMaterialAccess,
  teamMaterialVersion,
} from '../materials/index.ts'
import { recordDialoguePassages } from './sources.ts'
import { authenticatedRun } from './input.ts'

export async function serveDialogueMaterials(
  ctx: Context,
  key: KeyObject | undefined,
  id: string,
  request: IncomingMessage,
) {
  const input = signedMaterialCall.safeParse(await jsonBody(request, dialogueMaterialByteLimit)),
    proof = request.headers['x-teloa-proof']
  if (!key || !input.success || typeof proof !== 'string')
    throw new HttpError(403, 'employee_dialogue_proof_required')
  return issueMaterialResult(ctx, key, id, input.data, proof)
}

export async function receiveListeningMaterial(
  ctx: Context,
  key: KeyObject,
  frame: DialogueMaterialRequest,
  binding: Binding,
  readBody: () => Promise<Buffer>,
  signal: AbortSignal,
) {
  const { executionId, digest, proof } = frame
  // Confirm this socket owns the running command before pulling any bytes from its listener.
  await ctx.database.transaction((c) =>
    authenticatedRun(c, executionId, dialogueMaterialPath(executionId), digest, proof, binding),
  )
  const input = signedMaterialCall.parse(JSON.parse((await readBody()).toString('utf8')))
  return issueMaterialResult(ctx, key, executionId, input, proof, binding, signal)
}

async function issueMaterialResult(
  ctx: Context,
  key: KeyObject,
  id: string,
  input: ReturnType<typeof signedMaterialCall.parse>,
  proof: string,
  binding?: Binding,
  signal?: AbortSignal,
) {
  const { call, callId } = input,
    path = dialogueMaterialPath(id),
    digest = sha256(canonicalJson(input))
  async function authorize(c: PoolClient) {
    signal?.throwIfAborted()
    const scope = await authenticatedRun(c, id, path, digest, proof, binding)
    const issued = (
      await c.query<{ material_edit: boolean; project_membership_id: string | null }>(
        'SELECT material_edit,project_membership_id FROM employee_dialogue_inputs WHERE execution_id=$1',
        [id],
      )
    ).rows[0]
    if (!issued || (scope.project?.membership ?? null) !== issued.project_membership_id)
      throw new HttpError(403, 'employee_dialogue_input_required')
    if (call.kind === 'revise') {
      if (!issued.material_edit) throw new HttpError(403, 'material_edit_not_allowed')
      await requireMaterialAccess(
        c,
        scope.owner,
        scope.run.team,
        scope.run.employee,
        call.documentId,
        true,
      )
      const previous = await c.query(
        'SELECT 1 FROM material_write_requests WHERE workspace_id=$1 AND request_id=$2 AND document_id=$3 AND version IS NOT NULL',
        [scope.owner.workspace.id, callId, call.documentId],
      )
      const version = previous.rowCount
        ? await ctx.materials.version(c, call.documentId, call.version)
        : await teamMaterialVersion(
            ctx.materials,
            c,
            scope.owner,
            scope.run.team,
            call.documentId,
            call.version,
            scope.run.employee,
          )
      if (version.digest !== call.digest) throw new HttpError(409, 'material_digest_changed')
    }
    return scope
  }
  async function seal(token: string, result: MaterialToolResult) {
    const sealed = await sealScopedInput(input.key, materialToolResult, result)
    return { sealed, proof: requestProof(key, token, 'RESPONSE', path, sha256(sealed)) }
  }
  if (call.kind !== 'revise') {
    return ctx.database.transaction(async (c) => {
      const { owner, run } = await authorize(c)
      const result =
        call.kind === 'references'
          ? {
              kind: 'references' as const,
              ...(await executionMaterialReferences(
                c,
                owner,
                run.project,
                run.team,
                run.employee,
                null,
                call.after ?? null,
              )),
            }
          : await readEmployeeMaterial(
              ctx.materials,
              c,
              owner,
              run.team,
              run.employee,
              null,
              call,
              (passages) => recordDialoguePassages(c, id, call.kind === 'read', passages),
              run.project,
            )
      return seal(run.token, result)
    })
  }
  const { owner, run } = await ctx.database.transaction(authorize)
  const saved = await ctx.materials.write(
    owner,
    call.documentId,
    {
      requestId: callId,
      expectedVersion: call.version,
      title: call.title,
      format: call.format,
      body: call.body,
    },
    {
      team: run.team,
      employee: run.employee,
      turn: id,
      authorize: async (c) => {
        await authorize(c)
      },
    },
  )
  return seal(run.token, { kind: 'saved', ...saved })
}
