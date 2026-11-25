import {
  recordReferenceType,
  type BusinessFields,
  type BusinessRecordReference,
  type TeamResource,
} from '@teloa/protocol'
import { z } from 'zod'
import type { PoolClient } from 'pg'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { recordScopePredicate, type RecordVisibility } from '../record-visibility/index.ts'

type RecordType = Extract<TeamResource, { kind: 'record-type' }>
type Target = {
  id: string
  record: string
  type: string
  source: string | null
  namespace: string
  key: string
}

const requestedFacts = z.array(z.uuid()).min(1).max(32)
export async function readRecordReferences(
  c: PoolClient,
  team: string,
  type: string,
  employee: string | null,
  ids: string[],
): Promise<BusinessRecordReference[]> {
  if (!z.uuid().safeParse(type).success || !requestedFacts.safeParse(ids).success)
    throw new HttpError(400, 'invalid_record_references')
  const { rows } = await c.query<
    Omit<BusinessRecordReference, 'title'> & {
      definition: RecordType
      fields: BusinessFields
      externalId: string | null
    }
  >(
    `SELECT f.id,v.record_id AS "recordId",v.id AS "recordVersionId",v.version,r.external_key AS "externalId",v.fields,t.definition
     FROM business_source_facts f JOIN business_record_index r ON r.id=f.record_id
     JOIN business_record_versions v ON v.id=f.version_id JOIN team_versions t ON t.id=v.record_type_version
     WHERE r.team_id=$1 AND r.record_type_id=$2 AND ${recordScopePredicate} AND f.id=ANY($4::uuid[])`,
    [team, type, employee, ids],
  )
  return rows.map(({ definition, fields, externalId, ...identity }) => {
    const field = definition.definition.fields.find((f) => f.type === 'text' && fields[f.key])
    const value = field && fields[field.key]
    return {
      ...identity,
      title: typeof value === 'string' ? value : (externalId ?? identity.recordId),
    }
  })
}

/** A field stores the selected fact IDs. A grant for the containing record never grants its targets. */
export async function checkRecordReferences(
  client: PoolClient,
  team: string,
  type: RecordType,
  fields: BusinessFields,
  reader?: { owner: TeamScope; employee: string; visibility: RecordVisibility },
) {
  const selections = type.definition.fields.flatMap((field) => {
    if (!('referenceType' in field) || !Object.hasOwn(fields, field.key)) return []
    const value = fields[field.key]!
    const target = recordReferenceType(type, field.referenceType)
    if (!target) throw new HttpError(422, 'unbound_resource_reference')
    // Field shape and UUIDs have already been validated by checkedRecordFields.
    const ids = Array.isArray(value) ? value : [String(value)]
    return [{ target, ids }]
  })
  if (!selections.length) return
  const ids = [...new Set(selections.flatMap((s) => s.ids))]
  const { rows } = await client.query<Target>(
    `SELECT f.id,r.id AS record,r.record_type_id AS type,r.source_id AS source,t.source AS namespace,t.resource_key AS key
     FROM business_source_facts f JOIN business_record_index r ON r.id=f.record_id
     JOIN team_resources t ON t.id=r.record_type_id
     WHERE f.team_id=$1 AND f.id=ANY($2::uuid[])`,
    [team, ids],
  )
  const targets = new Map(rows.map((t) => [t.id, t]))
  const readable = new Set<string>()
  for (const { target, ids } of selections) {
    const records = new Set<string>()
    for (const id of ids) {
      const row = targets.get(id)
      if (!row || row.namespace !== target.source || row.key !== target.key)
        throw new HttpError(404, 'record_reference_unavailable')
      const scope = row.type + '/' + (row.source ?? '')
      if (reader && !readable.has(scope)) {
        try {
          await reader.visibility.require(
            client,
            reader.owner,
            team,
            reader.employee,
            row.type,
            row.source,
          )
        } catch (error) {
          if (error instanceof HttpError && error.status === 404)
            throw new HttpError(404, 'record_reference_unavailable')
          throw error
        }
        readable.add(scope)
      }
      if (records.has(row.record)) throw new HttpError(422, 'duplicate_record_reference')
      records.add(row.record)
    }
  }
}
