import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { BusinessFact, SourceReading, TeamResource } from '@teloa/protocol'
import { matchesRecordField, orderedRecordChoices } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { SourceRule } from '../sources/index.ts'
import { checkRecordReferences } from './references.ts'

type RecordDefinition = Extract<TeamResource, { kind: 'record-type' }>['definition']
type Current = {
  version_id: string
  body_digest: string
  source_order: string | null
  occurred_at: Date | null
}
export function checkedRecordFields(
  reading: Pick<SourceReading, 'fields' | 'withdrawn'>,
  definition: RecordDefinition,
) {
  const fields = new Map(definition.fields.map((f) => [f.key, f]))
  if (
    !reading.withdrawn &&
    definition.fields.some((f) => f.required && !Object.hasOwn(reading.fields, f.key))
  )
    throw new HttpError(422, 'required_record_field_missing')
  const checked = { ...reading.fields }
  for (const [key, value] of Object.entries(reading.fields)) {
    const field = fields.get(key)
    if (!field) throw new HttpError(422, 'unknown_record_field')
    if (field.type === 'multi-enum') {
      const choices = orderedRecordChoices(field.values, value)
      if (!choices) throw new HttpError(422, 'invalid_record_field')
      checked[key] = choices
    } else if (!matchesRecordField(field, value)) throw new HttpError(422, 'invalid_record_field')
  }
  return checked
}
function disposition(
  reading: SourceReading,
  current: Current | undefined,
): BusinessFact['disposition'] {
  if (!current) return 'current-at-ingest'
  if (reading.order !== null && current.source_order !== null) {
    const next = BigInt(reading.order),
      before = BigInt(current.source_order)
    if (next !== before) return next > before ? 'current-at-ingest' : 'historical'
    return 'order-unknown'
  }
  if (reading.occurredAt !== null && current.occurred_at) {
    const difference = Date.parse(reading.occurredAt) - current.occurred_at.getTime()
    if (difference !== 0) return difference > 0 ? 'current-at-ingest' : 'historical'
  }
  return 'order-unknown'
}
/** The team stream is locked by the page transaction before any of its facts become visible. */
export async function applyReading(
  client: PoolClient,
  rule: SourceRule,
  type: Extract<TeamResource, { kind: 'record-type' }>,
  input: SourceReading,
) {
  const reading = { ...input, fields: checkedRecordFields(input, type.definition) }
  await checkRecordReferences(client, rule.teamId, type, reading.fields)
  const { eventKey, ...payload } = reading
  const digest = sha256(canonicalJson(payload))
  const seen = (
    await client.query<{ fact_id: string; payload_digest: string }>(
      'SELECT fact_id,payload_digest FROM business_source_events WHERE rule_id=$1 AND external_key=$2 AND event_key=$3',
      [rule.ruleId, reading.externalId, eventKey],
    )
  ).rows[0]
  if (seen) {
    if (seen.payload_digest !== digest) throw new HttpError(409, 'source_event_changed')
    return seen.fact_id
  }
  const record = (
    await client.query<{ id: string; current_fact_id: string | null }>(
      `INSERT INTO business_record_index(id,team_id,record_type_id,source_id,external_key) VALUES($1,$2,$3,$4,$5)
   ON CONFLICT(team_id,record_type_id,source_id,external_key) DO UPDATE SET external_key=EXCLUDED.external_key RETURNING id,current_fact_id`,
      [randomUUID(), rule.teamId, rule.recordTypeId, rule.id, reading.externalId],
    )
  ).rows[0]!
  const previous = (
    await client.query<{ id: string; payload_digest: string }>(
      'SELECT id,payload_digest FROM business_source_facts WHERE record_id=$1 AND source_revision=$2',
      [record.id, reading.revision],
    )
  ).rows[0]
  if (previous && previous.payload_digest !== digest)
    throw new HttpError(409, 'source_revision_changed')
  let factId = previous?.id
  if (!factId) {
    const current = record.current_fact_id
      ? (
          await client.query<Current>(
            `SELECT f.version_id,v.body_digest,f.source_order,f.occurred_at FROM business_source_facts f JOIN business_record_versions v ON v.id=f.version_id WHERE f.id=$1`,
            [record.current_fact_id],
          )
        ).rows[0]
      : undefined
    const state = disposition(reading, current)
    const bodyDigest = sha256(
      canonicalJson({
        recordTypeVersionId: rule.recordTypeVersionId,
        withdrawn: reading.withdrawn,
        fields: reading.fields,
      }),
    )
    let versionId = current?.version_id
    if (!current || bodyDigest !== current.body_digest) {
      versionId = randomUUID()
      await client.query(
        `INSERT INTO business_record_versions(id,record_id,record_type_version,source_version,version,body_digest,withdrawn,fields)
       SELECT $1,$2,$3,$4,COALESCE(max(version),0)+1,$5,$6,$7 FROM business_record_versions WHERE record_id=$2`,
        [
          versionId,
          record.id,
          rule.recordTypeVersionId,
          rule.sourceVersionId,
          bodyDigest,
          reading.withdrawn,
          reading.fields,
        ],
      )
    }
    factId = randomUUID()
    const position = (
      await client.query<{ last_position: string }>(
        'UPDATE business_fact_positions SET last_position=last_position+1 WHERE team_id=$1 RETURNING last_position',
        [rule.teamId],
      )
    ).rows[0]!.last_position
    await client.query(
      `INSERT INTO business_source_facts(id,team_id,position,rule_id,record_id,version_id,source_revision,payload_digest,source_order,occurred_at,disposition)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        factId,
        rule.teamId,
        position,
        rule.ruleId,
        record.id,
        versionId,
        reading.revision,
        digest,
        reading.order,
        reading.occurredAt,
        state,
      ],
    )
    if (state === 'current-at-ingest')
      await client.query('UPDATE business_record_index SET current_fact_id=$1 WHERE id=$2', [
        factId,
        record.id,
      ])
  }
  await client.query(
    'INSERT INTO business_source_events(rule_id,external_key,event_key,fact_id,payload_digest) VALUES($1,$2,$3,$4,$5)',
    [rule.ruleId, reading.externalId, eventKey, factId, digest],
  )
  return factId
}
