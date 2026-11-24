import type { KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import { presentedResource } from '@teloa/protocol'
import {
  canonicalJson,
  recordEntryResult,
  requestProof,
  sealScopedInput,
  sha256,
  signedRecordEntry,
  type RecordEntryResult,
} from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { issuedToolTurn } from './tool-access.ts'

export async function serveRecordEntry(
  ctx: Context,
  key: KeyObject | undefined,
  id: string,
  request: IncomingMessage,
) {
  const parsed = signedRecordEntry.safeParse(await jsonBody(request, 3 * 1024 * 1024))
  const proof = request.headers['x-teloa-proof']
  if (!key || !parsed.success || typeof proof !== 'string')
    throw new HttpError(403, 'turn_proof_required')
  const path = '/node/turns/' + id + '/record-entries',
    digest = sha256(canonicalJson(parsed.data))
  return ctx.database.transaction(async (client) => {
    const { row, owner } = await issuedToolTurn(ctx, client, id, path, digest, proof)
    if (row.purpose !== 'submit' || !row.record_entry_grants?.length)
      throw new HttpError(403, 'record_entry_not_offered')
    const call = parsed.data.call
    let result: RecordEntryResult
    if (call.kind === 'types') {
      const allowed = await ctx.recordVisibility.allowedEntryGrants(
        client,
        row.team_id,
        row.employee_id,
        row.record_entry_grants,
      )
      const types = await ctx.teamResources.adopted(client, row.team_id)
      const admitted = new Set(allowed.map((g) => g.recordTypeId))
      const available = types
        .filter((item) => admitted.has(item.id) && (!call.after || item.id > call.after))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      const items = available.slice(0, 4).map((item) => {
        const resource = presentedResource(item.resource, item.settings)
        if (resource.kind !== 'record-type') throw new HttpError(409, 'record_definition_changed')
        return {
          id: item.id,
          versionId: item.versionId,
          title: resource.title,
          fields: resource.definition.fields,
        }
      })
      result = {
        kind: 'types',
        items,
        next: available.length > items.length ? items.at(-1)!.id : null,
      }
    } else {
      const receipt = await ctx.businessRecords.enterForTask(
        client,
        owner,
        row.team_id,
        call.recordTypeId,
        row.id,
        call,
      )
      result = { kind: 'saved', ...receipt }
    }
    const sealed = await sealScopedInput(parsed.data.key, recordEntryResult, result)
    return { sealed, proof: requestProof(key, row.token, 'RESPONSE', path, sha256(sealed)) }
  })
}
