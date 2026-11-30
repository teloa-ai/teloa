import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  EmployeeScriptGrant,
  EmployeeScriptGrantReceipt,
  EmployeeScriptGrantRequest,
} from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import {
  programDeclaration,
  programManifest,
  requireFixedProgram,
  type ProgramScope,
} from './programs.ts'

type Reader = Pick<PoolClient, 'query'>
const columns =
  'request_id AS "requestId",script,installation_revision AS "installationRevision",revision,granted'
async function employee(reader: Reader, scope: ProgramScope, id: string, lock = false) {
  const { rows } = await reader.query<{ retired: boolean }>(
    `SELECT status='retired' OR retirement_request IS NOT NULL AS retired FROM team_employees
      WHERE team_id=$1 AND id::text=$2` + (lock ? ' FOR SHARE' : ''),
    [scope.team, id],
  )
  if (!rows[0]) throw new HttpError(404, 'employee_not_found')
  return rows[0]
}
export async function employeeScriptGrants(reader: Reader, scope: ProgramScope, id: string) {
  const row = await programDeclaration(reader, scope)
  await employee(reader, scope, id)
  const { rows } = await reader.query<EmployeeScriptGrant>(
    'SELECT DISTINCT ON(script) ' +
      columns +
      ' FROM employee_skill_program_grants WHERE workspace_id=$1 AND artifact_id=$2 AND employee_id=$3 ORDER BY script,revision DESC',
    [scope.workspace, row.storedId, id],
  )
  return { versionId: row.versionId, digest: row.digest, grants: rows }
}
async function latest(reader: Reader, artifact: string, id: string, script: string) {
  const { rows } = await reader.query<EmployeeScriptGrant>(
    'SELECT ' +
      columns +
      ' FROM employee_skill_program_grants WHERE artifact_id=$1 AND employee_id=$2 AND script=$3 ORDER BY revision DESC LIMIT 1',
    [artifact, id, script],
  )
  return rows[0]
}

/** Resolve both current grants after taking the same resource lock as an owner changing either. */
export async function permittedEmployeeScript(
  client: PoolClient,
  scope: ProgramScope,
  employeeId: string,
  script: string,
  version: string,
  digest: string,
) {
  await programDeclaration(client, scope, true)
  const definition = await programDeclaration(client, scope)
  requireFixedProgram(definition, version, digest)
  const person = await employee(client, scope, employeeId, true)
  if (
    person.retired ||
    !definition.verified ||
    !definition.storedId ||
    !definition.bytes ||
    !definition.permission?.granted
  )
    throw new HttpError(403, 'skill_program_permission_required')
  const grant = await latest(client, definition.storedId, employeeId, script)
  if (!grant?.granted || grant.installationRevision !== definition.permission.revision)
    throw new HttpError(403, 'employee_script_permission_required')
  return {
    artifact: { id: definition.storedId, digest, bytes: definition.bytes },
    installationRevision: definition.permission.revision,
    employeeRevision: grant.revision,
  }
}
async function saved(reader: Reader, workspace: string, request: string) {
  return (
    await reader.query<EmployeeScriptGrant & { artifact: string; employee: string }>(
      'SELECT ' +
        columns +
        ',artifact_id AS artifact,employee_id AS employee FROM employee_skill_program_grants WHERE workspace_id=$1 AND request_id::text=$2',
      [workspace, request],
    )
  ).rows[0]
}
function receipt(row: EmployeeScriptGrant): EmployeeScriptGrant {
  const { requestId, script, revision, granted, installationRevision } = row
  return { requestId, script, revision, granted, installationRevision }
}
export async function employeeScriptGrantReceipt(
  reader: Reader,
  scope: ProgramScope,
  id: string,
  requestId: string,
): Promise<EmployeeScriptGrantReceipt> {
  const decision = (alias: 'g' | 'q') =>
    `jsonb_build_object('requestId',${alias}.request_id,'script',${alias}.script,'installationRevision',
      ${alias}.installation_revision,'granted',${alias}.granted,'revision',${alias}.revision)`
  const { rows } = await reader.query<EmployeeScriptGrantReceipt>(
    `SELECT a.version_id AS "versionId",a.digest,${decision('g')} AS receipt,
      CASE WHEN t.removed_at IS NULL AND r.version_id=a.version_id THEN
        (SELECT ${decision('q')} FROM employee_skill_program_grants q WHERE q.artifact_id=a.id
         AND q.employee_id=g.employee_id AND q.script=g.script ORDER BY q.revision DESC LIMIT 1) END AS current
     FROM employee_skill_program_grants g JOIN team_resource_artifacts a ON a.id=g.artifact_id
     JOIN team_resources r ON r.id=a.resource_id JOIN teams t ON t.id=r.team_id AND t.workspace_id=g.workspace_id
     WHERE g.workspace_id=$1 AND t.id::text=$2 AND r.id::text=$3 AND g.employee_id::text=$4 AND g.request_id::text=$5`,
    [scope.workspace, scope.team, scope.resource, id, requestId],
  )
  if (!rows[0]) throw new HttpError(404, 'employee_script_receipt_missing')
  return rows[0]
}

export async function decideEmployeeScriptGrant(
  ctx: Context,
  scope: ProgramScope,
  id: string,
  input: EmployeeScriptGrantRequest,
): Promise<EmployeeScriptGrantReceipt> {
  // An existing receipt stays readable even if the program file is later lost or withdrawn.
  const prior = await saved(ctx.database.pool, scope.workspace, input.requestId)
  const manifest =
    input.granted && !prior
      ? (await programManifest(ctx, scope, input.versionId, input.digest)).manifest
      : null
  return ctx.database.transaction(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      scope.workspace + ':employee-script:' + input.requestId,
    ])
    await programDeclaration(c, scope, true)
    const definition = await programDeclaration(c, scope)
    requireFixedProgram(definition, input.versionId, input.digest)
    const person = await employee(c, scope, id, true)
    const previous = await saved(c, scope.workspace, input.requestId)
    const artifact = definition.storedId
    if (previous) {
      if (
        previous.artifact !== artifact ||
        previous.employee !== id ||
        previous.script !== input.script ||
        previous.granted !== input.granted ||
        previous.revision !== input.previousRevision + 1 ||
        previous.installationRevision !== input.installationRevision
      )
        throw new HttpError(409, 'employee_script_request_changed')
      return {
        versionId: definition.versionId,
        digest: definition.digest,
        receipt: receipt(previous),
        current: (await latest(c, previous.artifact, id, input.script))!,
      }
    }
    if (!artifact) throw new HttpError(409, 'skill_program_file_required')
    const current = await latest(c, artifact, id, input.script)
    const alreadyDecided = input.granted
      ? current?.granted && current.installationRevision === input.installationRevision
      : !current?.granted
    if ((current?.revision ?? 0) !== input.previousRevision || alreadyDecided)
      throw new HttpError(409, 'employee_script_grant_changed')
    if (input.granted) {
      if (person.retired) throw new HttpError(409, 'employee_retired')
      if (
        !definition.permission?.granted ||
        definition.permission.revision !== input.installationRevision
      )
        throw new HttpError(409, 'skill_program_permission_changed')
      if (!manifest?.scripts.some((script) => script.id === input.script))
        throw new HttpError(409, 'skill_script_unavailable')
    }
    const { rows } = await c.query<EmployeeScriptGrant>(
      `INSERT INTO employee_skill_program_grants(workspace_id,request_id,artifact_id,employee_id,script,installation_revision,revision,granted)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ` + columns,
      [
        scope.workspace,
        input.requestId,
        artifact,
        id,
        input.script,
        input.installationRevision,
        input.previousRevision + 1,
        input.granted,
      ],
    )
    return {
      versionId: definition.versionId,
      digest: definition.digest,
      receipt: rows[0]!,
      current: rows[0]!,
    }
  })
}
