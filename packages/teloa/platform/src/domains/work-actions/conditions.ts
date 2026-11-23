import type { PoolClient } from 'pg'
import { matchesResourceField, type ProposedAction, type TeamResource } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { recordConditions } from '../records/index.ts'

type Action = Extract<TeamResource, { kind: 'business-action' }>['definition']
export function checkParameters(
  fields: Action['parameters'],
  parameters: ProposedAction['parameters'],
) {
  if (!fields) return
  const defined = new Set(fields.map((f) => f.key))
  if (Object.keys(parameters).some((k) => !defined.has(k)))
    throw new HttpError(422, 'unknown_action_parameter')
  for (const field of fields) {
    if (!Object.hasOwn(parameters, field.key)) {
      if (field.required) throw new HttpError(422, 'required_action_parameter_missing')
      continue
    }
    const value = parameters[field.key]
    const valid =
      matchesResourceField(field.type, value) &&
      !(field.required && typeof value === 'string' && !value.trim())
    if (!valid) throw new HttpError(422, 'invalid_action_parameter')
  }
}
export async function checkActionRecord(
  client: PoolClient,
  team: string,
  record: string,
  conditions: Action['conditions'],
) {
  const values: unknown[] = [team, record]
  const predicates = recordConditions(conditions ?? [], values, 'v.fields')
  const match = await client.query(
    'SELECT r.id FROM business_record_index r JOIN business_source_facts f ON f.id=r.current_fact_id JOIN business_record_versions v ON v.id=f.version_id WHERE r.team_id=$1 AND r.id=$2 AND NOT v.withdrawn ' +
      predicates.map((p) => ' AND ' + p).join('') +
      ' FOR SHARE OF r',
    values,
  )
  if (!match.rowCount) throw new HttpError(409, 'action_record_no_longer_eligible')
}
