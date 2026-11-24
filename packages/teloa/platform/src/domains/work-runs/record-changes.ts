import type { KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import { recordChangeReceipt } from '@teloa/protocol'
import {
  canonicalJson,
  requestProof,
  sealScopedInput,
  sha256,
  signedRecordChange,
} from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { issuedToolTurn } from './tool-access.ts'

export async function serveRecordChanges(
  ctx: Context,
  key: KeyObject | undefined,
  id: string,
  request: IncomingMessage,
) {
  const parsed = signedRecordChange.safeParse(await jsonBody(request, 256 * 1024)),
    proof = request.headers['x-teloa-proof']
  if (!key || !parsed.success || typeof proof !== 'string')
    throw new HttpError(403, 'turn_proof_required')
  const path = '/node/turns/' + id + '/record-changes'
  return ctx.database.transaction(async (c) => {
    const { row, owner } = await issuedToolTurn(
      ctx,
      c,
      id,
      path,
      sha256(canonicalJson(parsed.data)),
      proof,
    )
    if (row.purpose !== 'submit' || !row.record_change_grants?.length)
      throw new HttpError(403, 'record_change_not_offered')
    const result = await ctx.recordChanges.employeeCommand(
      c,
      owner,
      row.team_id,
      row.id,
      parsed.data.call,
    )
    const sealed = await sealScopedInput(parsed.data.key, recordChangeReceipt, result)
    return { sealed, proof: requestProof(key, row.token, 'RESPONSE', path, sha256(sealed)) }
  })
}
