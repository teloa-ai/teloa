import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { LocalRecordWrite, LocalRecordReceipt } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { requireFormalTeam, teamAcceptsWork, type TeamScope } from '../teams/index.ts'
import type { TeamResources } from '../resources/index.ts'
import { checkedRecordFields } from './apply-reading.ts'
import { checkRecordReferences } from './references.ts'
import type { RecordVisibility } from '../record-visibility/index.ts'

export type RecordEmployeeOrigin = { employeeId: string; taskId: string; turnId: string }

type Current = LocalRecordReceipt & { digest: string; sourceId: string | null }

export async function lockFactStream(client: PoolClient, team: string) {
  await client.query(
    'INSERT INTO business_fact_positions(team_id) VALUES($1) ON CONFLICT(team_id) DO UPDATE SET team_id=EXCLUDED.team_id',
    [team],
  )
}

export async function writeLocalRecord(
  client: PoolClient,
  resources: TeamResources,
  visibility: RecordVisibility,
  owner: TeamScope,
  team: string,
  type: string,
  input: LocalRecordWrite,
  origin?: RecordEmployeeOrigin | { adoptedChangeId: string },
): Promise<{ receipt: LocalRecordReceipt; changed: boolean }> {
  await requireFormalTeam(client, owner, team)
  const active = await teamAcceptsWork(client, team)
  // Collectors also lock the team stream before appending facts and evaluating plans.
  await lockFactStream(client, team)
  const employee = origin && 'employeeId' in origin ? origin : undefined
  const adoption = origin && 'adoptedChangeId' in origin ? origin.adoptedChangeId : undefined
  const signature = sha256(
    canonicalJson({
      type,
      input,
      ...(adoption ? { adoptedChangeId: adoption } : {}),
      ...(employee ? { employeeId: employee.employeeId, taskId: employee.taskId } : {}),
    }),
  )
  const previous = (
    await client.query<LocalRecordReceipt & { signature: string }>(
      `SELECT w.signature,f.id AS "factId",f.record_id AS "recordId",v.id AS "recordVersionId",v.version
       FROM business_local_writes w JOIN business_source_facts f ON f.id=w.fact_id
       JOIN business_record_versions v ON v.id=f.version_id WHERE w.team_id=$1 AND w.request_id=$2`,
      [team, input.requestId],
    )
  ).rows[0]
  if (previous) {
    const { signature: saved, ...receipt } = previous
    if (signature !== saved) throw new HttpError(409, 'local_record_request_changed')
    return { receipt, changed: false }
  }
  // A verified running employee can finish the assigned task during archive.
  if (!active && !origin) throw new HttpError(409, 'team_archived')
  if (employee && input.target.kind !== 'create')
    throw new HttpError(403, 'record_entry_create_only')
  const adopted = (await resources.adopted(client, team)).find((r) => r.id === type)
  if (!adopted || adopted.resource.kind !== 'record-type')
    throw new HttpError(404, 'record_type_missing')
  if (adopted.versionId !== input.definitionVersionId)
    throw new HttpError(409, 'record_definition_changed')
  const fields = checkedRecordFields(
    { fields: input.fields, withdrawn: false },
    adopted.resource.definition,
  )
  await checkRecordReferences(
    client,
    team,
    adopted.resource,
    fields,
    employee ? { owner, employee: employee.employeeId, visibility } : undefined,
  )
  const digest = sha256(
    canonicalJson({
      recordTypeVersionId: adopted.versionId,
      withdrawn: false,
      fields,
    }),
  )
  const recordId = input.target.kind === 'create' ? randomUUID() : input.target.recordId
  let state: Current | undefined
  if (input.target.kind === 'create') {
    await client.query(
      'INSERT INTO business_record_index(id,team_id,record_type_id) VALUES($1,$2,$3)',
      [recordId, team, type],
    )
  } else {
    state = (
      await client.query<Current>(
        `SELECT r.id AS "recordId", r.source_id AS "sourceId", f.id AS "factId",v.id AS "recordVersionId",v.version,v.body_digest AS digest
       FROM business_record_index r JOIN business_source_facts f ON f.id=r.current_fact_id
       JOIN business_record_versions v ON v.id=f.version_id
       WHERE r.id=$1 AND r.team_id=$2 AND r.record_type_id=$3 FOR UPDATE OF r`,
        [recordId, team, type],
      )
    ).rows[0]
    if (!state) throw new HttpError(404, 'record_not_found')
    if (state.sourceId !== null) throw new HttpError(409, 'source_record_managed_externally')
    if (state.recordVersionId !== input.target.expectedVersionId)
      throw new HttpError(409, 'record_version_changed')
  }
  let receipt: LocalRecordReceipt
  const changed = state?.digest !== digest
  if (state && !changed) {
    receipt = {
      recordId,
      recordVersionId: state.recordVersionId,
      factId: state.factId,
      version: state.version,
    }
  } else {
    const version = (state?.version ?? 0) + 1,
      recordVersionId = randomUUID(),
      factId = randomUUID()
    await client.query(
      `INSERT INTO business_record_versions(id,record_id,record_type_version,version,body_digest,withdrawn,fields)
       VALUES($1,$2,$3,$4,$5,false,$6)`,
      [recordVersionId, recordId, adopted.versionId, version, digest, fields],
    )
    await client.query(
      `WITH position AS (UPDATE business_fact_positions SET last_position=last_position+1 WHERE team_id=$2 RETURNING last_position),
           edit AS (SELECT clock_timestamp() AS at)
       INSERT INTO business_source_facts(id,team_id,position,record_id,version_id,payload_digest,occurred_at,observed_at,disposition,author_user_id,author_employee_id,actor_task,actor_turn,adopted_change)
       SELECT $1,$2,last_position,$3,$4,$5,edit.at,edit.at,'current-at-ingest',$6,$7,$8,$9,$10 FROM position,edit`,
      [
        factId,
        team,
        recordId,
        recordVersionId,
        digest,
        employee ? null : owner.userId,
        employee?.employeeId ?? null,
        employee?.taskId ?? null,
        employee?.turnId ?? null,
        adoption ?? null,
      ],
    )
    await client.query('UPDATE business_record_index SET current_fact_id=$2 WHERE id=$1', [
      recordId,
      factId,
    ])
    receipt = { recordId, recordVersionId, factId, version }
  }
  await client.query(
    'INSERT INTO business_local_writes(team_id,request_id,signature,fact_id) VALUES($1,$2,$3,$4)',
    [team, input.requestId, signature, receipt.factId],
  )
  return { receipt, changed }
}
