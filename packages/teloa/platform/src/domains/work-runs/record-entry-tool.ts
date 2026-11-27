import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { presentedResource } from '@teloa/protocol'
import type { RecordEntryCall, RecordEntryResult } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { issuedToolTurn } from './tool-access.ts'

export async function employeeRecordEntry(
  ctx: Context,
  client: PoolClient,
  { row, owner }: Awaited<ReturnType<typeof issuedToolTurn>>,
  call: RecordEntryCall,
): Promise<RecordEntryResult> {
  if (call.kind === 'types') {
    const allowed = await ctx.recordVisibility.allowedEntryGrants(
      client,
      row.team_id,
      row.employee_id,
      row.record_entry_grants ?? [],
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
    return {
      kind: 'types',
      items,
      next: available.length > items.length ? items.at(-1)!.id : null,
    }
  }
  const receipt = await ctx.businessRecords.enterForTask(
    client,
    owner,
    row.team_id,
    call.recordTypeId,
    row.id,
    call,
  )
  return { kind: 'saved', ...receipt }
}
