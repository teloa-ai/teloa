import type { KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import {
  canonicalJson,
  requestProof,
  sealScopedInput,
  sha256,
  signedSkillRead,
  skillPassage,
} from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { skillStep } from '../resources/index.ts'
import { issuedToolTurn } from './tool-access.ts'

export async function serveSkillRead(
  ctx: Context,
  key: KeyObject | undefined,
  id: string,
  request: IncomingMessage,
) {
  const input = signedSkillRead.safeParse(await jsonBody(request))
  const proof = request.headers['x-teloa-proof']
  if (!key || !input.success || typeof proof !== 'string')
    throw new HttpError(403, 'turn_proof_required')
  const path = '/node/turns/' + id + '/skills',
    digest = sha256(canonicalJson(input.data))
  return ctx.database.transaction(async (client) => {
    const { row, task } = await issuedToolTurn(ctx, client, id, path, digest, proof)
    const call = input.data.call
    if (
      !task.templateVersionId ||
      task.teamId !== row.team_id ||
      !row.skill_resources?.includes(call.resourceId)
    )
      throw new HttpError(404, 'task_skill_unavailable')
    const result = await skillStep(ctx, client, row.team_id, task.templateVersionId, call)
    const sealed = await sealScopedInput(input.data.key, skillPassage, result)
    return { sealed, proof: requestProof(key, row.token, 'RESPONSE', path, sha256(sealed)) }
  })
}
