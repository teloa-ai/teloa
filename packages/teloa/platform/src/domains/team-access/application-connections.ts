import type { PoolClient } from 'pg'
import type { ApplicationConnectionChoice, ApplicationConnectionOption } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'

/** Only choices belonging to the employee's current calling account are shown. */
export async function applicationConnectionOptions(
  client: PoolClient,
  owner: TeamScope,
  team: string,
  employee?: string,
  project?: string,
): Promise<ApplicationConnectionOption[]> {
  await requireFormalTeam(client, owner, team)
  return (
    await client.query<ApplicationConnectionOption>(
      `SELECT DISTINCT app.id AS "applicationId", connection.id AS "connectionId", v.definition->>'title' AS title,
       connection.name, defaults.account_id=connection.id AS "isTeamDefault"
     FROM team_resources app JOIN team_versions v ON v.id=app.version_id
     JOIN team_employees person ON person.team_id=app.team_id AND person.status='active' AND person.retirement_request IS NULL AND ($3::uuid IS NULL OR person.id=$3)
     JOIN team_resource_bindings identity ON identity.resource_id=person.resource_id AND identity.kind='account'
     JOIN team_accounts employee_account ON employee_account.id=identity.account_id AND employee_account.kind='account'
     LEFT JOIN bindable_credentials employee_credential ON employee_credential.id::text=employee_account.settings->'secret'->>'credentialId'
       AND employee_credential.workspace_id=$2 AND employee_credential.revoked_at IS NULL
     JOIN employee_tool_grants g ON g.application_id=app.id AND g.employee_id=person.id AND g.account_id=employee_account.id AND g.revoked_at IS NULL
     LEFT JOIN team_resource_bindings defaults ON defaults.resource_id=app.id AND defaults.kind='connection'
     LEFT JOIN active_application_connection_grants extra ON extra.grant_id=g.id
     JOIN team_accounts connection ON (connection.id=defaults.account_id OR connection.id=extra.connection_id)
       AND connection.kind='connection' AND connection.workspace_id=$2 AND (connection.team_id IS NULL OR connection.team_id=$1)
     LEFT JOIN bindable_credentials connection_credential ON connection_credential.id::text=connection.settings->'secret'->>'credentialId'
       AND connection_credential.workspace_id=$2 AND connection_credential.revoked_at IS NULL
     WHERE app.team_id=$1 AND app.kind='application'
       AND ($4::uuid IS NULL OR EXISTS(SELECT 1 FROM project_members member WHERE member.project_id=$4 AND member.employee_id=person.id))
       AND (employee_account.settings->'secret'->>'mode'<>'platform' OR employee_credential.id IS NOT NULL)
       AND (connection.settings->'secret'->>'mode'<>'platform' OR connection_credential.id IS NOT NULL)
       AND (g.mcp_connection_id IS NULL OR g.mcp_connection_id=connection.id OR extra.connection_id=connection.id)
       AND (v.definition#>>'{definition,authentication}' IS DISTINCT FROM 'oauth' OR EXISTS(
         SELECT 1 FROM team_application_oauth oauth WHERE oauth.team_id=app.team_id AND oauth.application_id=app.id
           AND oauth.connection_id=connection.id AND oauth.identity_id=employee_account.id
           AND oauth.endpoint=connection.settings->>'url' AND oauth.state IN ('active','refreshing')
       ))
     ORDER BY title, name, "applicationId", "connectionId"`,
      [team, owner.workspace.id, employee ?? null, project ?? null],
    )
  ).rows.map((row) => ({ ...row, isTeamDefault: !!row.isTeamDefault }))
}

export async function requireApplicationConnectionChoices(
  client: PoolClient,
  owner: TeamScope,
  team: string,
  employee: string,
  choices: readonly ApplicationConnectionChoice[],
) {
  if (!choices.length) return
  const options = await applicationConnectionOptions(client, owner, team, employee)
  if (
    choices.some(
      (choice) =>
        !options.some(
          (candidate) =>
            choice.applicationId === candidate.applicationId &&
            choice.connectionId === candidate.connectionId,
        ),
    )
  )
    throw new HttpError(403, 'application_connection_not_authorized')
}

export async function originalTurnConnections(client: PoolClient, message: string) {
  return (
    await client.query<ApplicationConnectionChoice>(
      `SELECT selection.application_id AS "applicationId",selection.connection_id AS "connectionId"
     FROM conversation_messages m JOIN dialogue_application_connections selection ON selection.execution_id=m.execution_id
     WHERE m.id=$1 AND m.copied_from IS NULL AND selection.explicit ORDER BY selection.application_id`,
      [message],
    )
  ).rows
}

export async function pinAssignmentConnections(
  client: PoolClient,
  owner: TeamScope,
  input: {
    task: string
    team: string
    project: string | null
    employee: string
    chosen: readonly ApplicationConnectionChoice[]
  },
) {
  await requireApplicationConnectionChoices(client, owner, input.team, input.employee, input.chosen)
  await client.query(
    `INSERT INTO assignment_application_connections(task_id,application_id,connection_id)
    SELECT $1,application_id,connection_id FROM project_application_connections WHERE project_id=$2 AND team_id=$3`,
    [input.task, input.project, input.team],
  )
  for (const choice of input.chosen)
    await client.query(
      `INSERT INTO assignment_application_connections(task_id,application_id,connection_id)
      VALUES($1,$2,$3) ON CONFLICT(task_id,application_id) DO UPDATE SET connection_id=EXCLUDED.connection_id`,
      [input.task, choice.applicationId, choice.connectionId],
    )
}

export async function assignmentConnection(client: PoolClient, task: string, application: string) {
  return (
    await client.query<{ connectionId: string }>(
      'SELECT connection_id AS "connectionId" FROM assignment_application_connections WHERE task_id=$1 AND application_id=$2',
      [task, application],
    )
  ).rows[0]?.connectionId
}

export async function requireGrantConnection(
  client: PoolClient,
  grant: string,
  connection: string,
  defaultConnection: string | null,
) {
  if (connection === defaultConnection) return
  const linked = await client.query(
    `SELECT 1 FROM application_connection_grants c WHERE c.grant_id=$1 AND c.connection_id=$2
       AND EXISTS(SELECT 1 FROM active_application_connection_grants live WHERE live.grant_id=c.grant_id AND live.connection_id=c.connection_id)
       FOR SHARE OF c`,
    [grant, connection],
  )
  if (!linked.rowCount) throw new HttpError(403, 'application_connection_not_authorized')
}

export async function setGrantConnection(
  client: PoolClient,
  owner: TeamScope,
  access: import('./store.ts').TeamAccess,
  input: { team: string; employee: string; grant: string; connection: string; allowed: boolean },
) {
  await requireFormalTeam(client, owner, input.team)
  const selected = (
    await client.query<{
      transport: string
      account: string
      secretMode: string
      authentication: string
      mcpTransport: string | null
      application: string
      node: string | null
      digest: string | null
      tool: string
    }>(
      `SELECT version.definition#>>'{definition,transport}' AS transport, g.account_id AS account,
       account.settings->'secret'->>'mode' AS "secretMode", version.definition#>>'{definition,authentication}' AS authentication,
       version.definition#>>'{definition,mcpTransport}' AS "mcpTransport", g.application_id AS application,
       g.mcp_node_id AS node,g.mcp_tool_digest AS digest,g.tool
     FROM employee_tool_grants g JOIN team_employees employee ON employee.id=g.employee_id
     JOIN team_resources app ON app.id=g.application_id AND app.team_id=employee.team_id AND app.kind='application'
     JOIN team_versions version ON version.id=app.version_id JOIN team_accounts account ON account.id=g.account_id
     WHERE employee.team_id=$1 AND employee.id=$2 AND g.id=$3 AND g.revoked_at IS NULL FOR UPDATE OF g`,
      [input.team, input.employee, input.grant],
    )
  ).rows[0]
  if (!selected) throw new HttpError(404, 'employee_tool_not_authorized')
  if (!input.allowed) {
    await client.query(
      'DELETE FROM application_connection_grants WHERE grant_id=$1 AND connection_id=$2',
      [input.grant, input.connection],
    )
    return { connectionId: input.connection, allowed: false }
  }
  const target = await access.requireAccount(
    client,
    owner,
    input.team,
    input.connection,
    'connection',
  )
  await access.requireAccount(client, owner, input.team, selected.account, 'account')
  if (selected.transport === 'mcp' && selected.mcpTransport !== 'stdio') {
    const checked = await client.query(
      `SELECT 1 FROM team_mcp_catalogs m JOIN team_environments e ON e.team_id=$5
       JOIN node_bindings n ON n.environment_id=e.environment_id AND n.node_id=m.node_id AND n.revoked_at IS NULL
       WHERE m.application_id=$1 AND m.connection_id=$2 AND m.node_id=$3
         AND EXISTS(SELECT 1 FROM jsonb_array_elements(m.tools) entry(tool)
           WHERE entry.tool->>'name'=$4 AND entry.tool->>'digest'=$6) FOR SHARE OF m`,
      [
        selected.application,
        input.connection,
        selected.node,
        selected.tool,
        input.team,
        selected.digest,
      ],
    )
    if (!checked.rowCount) throw new HttpError(409, 'application_connection_verification_required')
  } else if (
    selected.transport !== 'http' ||
    !['none', 'bearer', 'oauth'].includes(selected.authentication)
  )
    throw new HttpError(409, 'application_connection_verification_required')
  if (
    selected.transport === 'http' &&
    selected.authentication === 'bearer' &&
    selected.secretMode === 'none' &&
    target.settings.secret.mode === 'none'
  )
    throw new HttpError(409, 'action_credential_unavailable')
  await client.query(
    'INSERT INTO application_connection_grants(grant_id,connection_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
    [input.grant, input.connection],
  )
  return { connectionId: input.connection, allowed: true }
}
