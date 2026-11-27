import type { KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import { z } from 'zod'
import { recordChangeReceipt } from '@teloa/protocol'
import {
  canonicalJson,
  recordEntryResult,
  requestProof,
  sealScopedInput,
  sha256,
  signedRecordChange,
  signedRecordEntry,
  signedSkillRead,
  skillPassage,
  taskToolByteLimits,
  taskToolPath,
  type Binding,
  type TaskToolRequest,
  type TaskToolResource,
} from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { skillStep } from '../resources/index.ts'
import { employeeRecordEntry } from './record-entry-tool.ts'
import { issuedToolTurn } from './tool-access.ts'

const commands = z.discriminatedUnion('resource', [
  z.object({ resource: z.literal('skills'), input: signedSkillRead }),
  z.object({ resource: z.literal('record-entries'), input: signedRecordEntry }),
  z.object({ resource: z.literal('record-changes'), input: signedRecordChange }),
])

function requireOffered(
  { row, task }: Awaited<ReturnType<typeof issuedToolTurn>>,
  resource: TaskToolResource,
) {
  if (
    resource === 'skills' &&
    (!task.templateVersionId || task.teamId !== row.team_id || !row.skill_resources?.length)
  )
    throw new HttpError(404, 'task_skill_unavailable')
  if (
    resource === 'record-entries' &&
    (row.purpose !== 'submit' || !row.record_entry_grants?.length)
  )
    throw new HttpError(403, 'record_entry_not_offered')
  if (
    resource === 'record-changes' &&
    (row.purpose !== 'submit' || !row.record_change_grants?.length)
  )
    throw new HttpError(403, 'record_change_not_offered')
}

async function issueTaskTool(
  ctx: Context,
  key: KeyObject,
  id: string,
  resource: TaskToolResource,
  raw: unknown,
  proof: string,
  binding?: Binding,
  signal?: AbortSignal,
) {
  const parsed = commands.safeParse({ resource, input: raw })
  if (!parsed.success) throw new HttpError(403, 'turn_proof_required')
  const command = parsed.data,
    path = taskToolPath(id, resource)
  return ctx.database.transaction(async (client) => {
    signal?.throwIfAborted()
    const turn = await issuedToolTurn(
      ctx,
      client,
      id,
      path,
      sha256(canonicalJson(command.input)),
      proof,
      binding,
    )
    requireOffered(turn, resource)
    const { row, owner, task } = turn
    let sealed: string
    switch (command.resource) {
      case 'skills': {
        const { key, call } = command.input
        if (!task.templateVersionId || !row.skill_resources?.includes(call.resourceId))
          throw new HttpError(404, 'task_skill_unavailable')
        const passage = await skillStep(ctx, client, row.team_id, task.templateVersionId, call)
        sealed = await sealScopedInput(key, skillPassage, passage)
        break
      }
      case 'record-entries': {
        const receipt = await employeeRecordEntry(ctx, client, turn, command.input.call)
        sealed = await sealScopedInput(command.input.key, recordEntryResult, receipt)
        break
      }
      case 'record-changes': {
        const receipt = await ctx.recordChanges.employeeCommand(
          client,
          owner,
          row.team_id,
          row.id,
          command.input.call,
        )
        sealed = await sealScopedInput(command.input.key, recordChangeReceipt, receipt)
        break
      }
    }
    signal?.throwIfAborted()
    return { sealed, proof: requestProof(key, row.token, 'RESPONSE', path, sha256(sealed)) }
  })
}

export async function serveTaskTool(
  ctx: Context,
  key: KeyObject | undefined,
  id: string,
  resource: TaskToolResource,
  req: IncomingMessage,
) {
  const raw = await jsonBody(req, taskToolByteLimits[resource]),
    proof = req.headers['x-teloa-proof']
  if (!key || typeof proof !== 'string') throw new HttpError(403, 'turn_proof_required')
  return issueTaskTool(ctx, key, id, resource, raw, proof)
}

export async function receiveTaskTool(
  ctx: Context,
  key: KeyObject,
  req: TaskToolRequest,
  binding: Binding,
  readBody: () => Promise<Buffer>,
  signal: AbortSignal,
) {
  const { executionId: id, resource, digest, proof } = req
  // Authorize this command before pulling its parameters, then recheck in the transaction that uses them.
  await ctx.database.transaction(async (client) => {
    signal.throwIfAborted()
    const turn = await issuedToolTurn(
      ctx,
      client,
      id,
      taskToolPath(id, resource),
      digest,
      proof,
      binding,
    )
    requireOffered(turn, resource)
  })
  const raw: unknown = JSON.parse((await readBody()).toString('utf8'))
  return issueTaskTool(ctx, key, id, resource, raw, proof, binding, signal)
}
