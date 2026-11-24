import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { ChangeEntryGrant, EntryGrant } from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import { requireFormalTeam, teamAcceptsWork, type TeamScope } from '../teams/index.ts'

const columns = 'id,record_type_id AS "recordTypeId",revision,enabled'

/** An employee's entry grants and in-flight writes serialize against the same employee row. */
async function lockEntryEmployee(
  client: PoolClient,
  team: string,
  employee: string,
  change = false,
) {
  const mode = change ? 'FOR NO KEY UPDATE' : 'FOR SHARE'
  const row = (
    await client.query<{ retired: boolean }>(
      "SELECT status='retired' OR retirement_request IS NOT NULL AS retired FROM team_employees WHERE team_id=$1 AND id::text=$2 " +
        mode,
      [team, employee],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'employee_not_found')
  return row
}

export async function entryGrants(client: PoolClient, team: string, employee: string) {
  return (
    await client.query<EntryGrant>(
      'SELECT DISTINCT ON (record_type_id) ' +
        columns +
        ' FROM business_entry_grants WHERE team_id=$1 AND employee_id=$2 ORDER BY record_type_id,revision DESC',
      [team, employee],
    )
  ).rows
}

export async function allowedEntryGrants(
  client: PoolClient,
  team: string,
  employee: string,
  issuedIds: readonly string[],
) {
  await lockEntryEmployee(client, team, employee)
  const issued = new Set(issuedIds)
  return (await entryGrants(client, team, employee)).filter(
    (grant) => grant.enabled && issued.has(grant.id),
  )
}

export async function decideEntryGrant(
  client: PoolClient,
  owner: TeamScope,
  team: string,
  employee: string,
  type: string,
  input: ChangeEntryGrant,
) {
  await requireFormalTeam(client, owner, team)
  const active = await teamAcceptsWork(client, team)
  const actor = await lockEntryEmployee(client, team, employee, true)
  const prior = (
    await client.query<EntryGrant>(
      'SELECT ' +
        columns +
        ' FROM business_entry_grants WHERE team_id=$1 AND employee_id=$2 AND request_id=$3',
      [team, employee, input.requestId],
    )
  ).rows[0]
  if (prior) {
    if (
      prior.recordTypeId !== type ||
      prior.enabled !== input.enabled ||
      prior.revision !== input.expectedRevision + 1
    )
      throw new HttpError(409, 'entry_grant_request_changed')
    return prior
  }
  if (input.enabled && (!active || actor.retired))
    throw new HttpError(409, 'entry_grant_unavailable')
  const resource = await client.query(
    "SELECT id FROM team_resources WHERE id::text=$1 AND team_id=$2 AND kind='record-type' FOR SHARE",
    [type, team],
  )
  if (!resource.rowCount) throw new HttpError(404, 'record_type_missing')
  const latest = (
    await client.query<EntryGrant>(
      'SELECT ' +
        columns +
        ' FROM business_entry_grants WHERE team_id=$1 AND employee_id=$2 AND record_type_id=$3 ORDER BY revision DESC LIMIT 1',
      [team, employee, type],
    )
  ).rows[0]
  if (
    (latest?.revision ?? 0) !== input.expectedRevision ||
    (latest?.enabled ?? false) === input.enabled
  )
    throw new HttpError(409, 'entry_grant_changed')
  const row = (
    await client.query<EntryGrant>(
      'INSERT INTO business_entry_grants(id,team_id,employee_id,record_type_id,request_id,revision,enabled,decided_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ' +
        columns,
      [
        randomUUID(),
        team,
        employee,
        type,
        input.requestId,
        input.expectedRevision + 1,
        input.enabled,
        owner.userId,
      ],
    )
  ).rows[0]!
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
  return row
}
