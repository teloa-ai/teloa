import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import {
  applicationReady,
  routeMaterial,
  type MaterialKind,
  sameMcpTool,
  versionKey,
  type TeamResource,
  type AccountDescriptor,
  type McpToolIdentity,
  type ResourceEnabledInput,
} from '@teloa/protocol'
import type { Database } from '../storage/index.ts'
import { HttpError } from '../http/index.ts'
import { requireTeam, requireFormalTeam, type TeamScope } from '../teams/index.ts'
import type { TeamResources, Adopted } from '../resources/index.ts'
import type { WorkspaceModelSettings } from '../models/index.ts'
import { configurePlanSchedule } from '../plan-schedules/index.ts'
import { observedMcpGrant } from '../mcp-tools/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

type Kind = AccountDescriptor['kind'] | 'program'
function required(r: TeamResource, connectedMcp = false): Kind[] {
  switch (r.kind) {
    case 'employee-template':
      return r.definition.needsModel ? ['account', 'model'] : ['account']
    case 'data-source':
      return ['collector']
    case 'application':
      return r.definition.transport === 'http' ||
        (r.definition.transport === 'mcp' &&
          (r.definition.mcpTransport === 'streamable-http' ||
            (connectedMcp && r.definition.mcpTransport !== 'stdio')))
        ? ['connection']
        : ['program']
    case 'extension':
      return ['program']
    case 'skill':
      return r.definition.program ? ['program'] : []
    default:
      return []
  }
}
type TeamAccount = {
  id: string
  teamId: string | null
  kind: AccountDescriptor['kind']
  name: string
  settings: AccountDescriptor['settings']
  active: boolean
}
const accountColumns = `a.id,a.team_id AS "teamId",a.kind,a.name,a.settings,
  (COALESCE(a.settings->'secret'->>'mode','none')<>'platform' OR c.id IS NOT NULL AND c.revoked_at IS NULL) AS active`
const accountJoin =
  " FROM team_accounts a LEFT JOIN bindable_credentials c ON c.id::text=a.settings->'secret'->>'credentialId' AND c.workspace_id=a.workspace_id AND (c.team_id IS NULL OR c.team_id=a.team_id) "
export class TeamAccess {
  private readonly db: Database
  private readonly resources: TeamResources
  private readonly models: WorkspaceModelSettings
  private readonly isOnline: (id: string) => boolean
  private readonly employeePaused: (
    client: PoolClient,
    owner: TeamScope,
    id: string,
  ) => Promise<void>
  constructor(
    db: Database,
    resources: TeamResources,
    models: WorkspaceModelSettings,
    online: (id: string) => boolean,
    employeePaused: (client: PoolClient, owner: TeamScope, id: string) => Promise<void>,
  ) {
    this.employeePaused = employeePaused
    this.db = db
    this.resources = resources
    this.models = models
    this.isOnline = online
  }
  async addAccount(owner: TeamScope, input: AccountDescriptor) {
    return this.db.transaction((client) => this.addAccountIn(client, owner, input))
  }
  async addAccountIn(client: PoolClient, owner: TeamScope, input: AccountDescriptor) {
    if (input.teamId) await requireFormalTeam(client, owner, input.teamId)
    const secret = input.settings.secret
    if (secret.mode === 'platform') {
      const allowed = await client.query<{ material_kind: MaterialKind; field_names: string[] }>(
        'SELECT material_kind,field_names FROM bindable_credentials WHERE id=$1 AND workspace_id=$2 AND (team_id IS NULL OR team_id=$3) AND revoked_at IS NULL AND model_profile IS NULL FOR SHARE',
        [secret.credentialId, owner.workspace.id, input.teamId],
      )
      const credential = allowed.rows[0]
      if (!credential) throw new HttpError(403, 'credential_scope_rejected')
      const kind = input.kind === 'model' ? routeMaterial(input.settings) : 'key'
      if (
        credential.material_kind !== kind ||
        (input.kind === 'model' &&
          input.settings.headers?.some((header) => !credential.field_names.includes(header.field)))
      )
        throw new HttpError(422, 'credential_incompatible')
    }
    const id = randomUUID()
    await client.query(
      'INSERT INTO team_accounts(id,workspace_id,team_id,kind,name,settings) VALUES($1,$2,$3,$4,$5,$6)',
      [id, owner.workspace.id, input.teamId, input.kind, input.name, input.settings],
    )
    return { id, ...input, active: true }
  }
  async accounts(owner: TeamScope, teamId: string) {
    return this.db.transaction(async (client) => {
      await requireTeam(client, owner, teamId)
      return (
        await client.query<TeamAccount>(
          'SELECT ' +
            accountColumns +
            accountJoin +
            'WHERE a.workspace_id=$1 AND (a.team_id IS NULL OR a.team_id=$2) ORDER BY a.name,a.id',
          [owner.workspace.id, teamId],
        )
      ).rows
    })
  }
  private async activeAccount(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    accountId: string,
  ) {
    const row = (
      await client.query<TeamAccount>(
        'SELECT ' +
          accountColumns +
          accountJoin +
          'WHERE a.id=$1 AND a.workspace_id=$2 AND (a.team_id IS NULL OR a.team_id=$3) FOR SHARE OF a',
        [accountId, owner.workspace.id, teamId],
      )
    ).rows[0]
    if (!row?.active) throw new HttpError(403, 'account_unavailable')
    return row
  }
  async employeeAccounts(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    employee: string,
    executionModel?: string | null,
  ) {
    await requireTeam(client, owner, team)
    const person = (
      await client.query<{ resource_id: string; status: string }>(
        'SELECT resource_id,status FROM team_employees WHERE team_id=$1 AND id=$2 FOR SHARE',
        [team, employee],
      )
    ).rows[0]
    if (person?.status !== 'active') throw new HttpError(409, 'employee_unavailable')
    const bindings = (
      await client.query<{ kind: string; account_id: string }>(
        "SELECT kind,account_id FROM team_resource_bindings WHERE resource_id=$1 AND kind IN('account','model') FOR SHARE",
        [person.resource_id],
      )
    ).rows
    const accountId = bindings.find((b) => b.kind === 'account')?.account_id,
      modelId =
        executionModel ??
        bindings.find((b) => b.kind === 'model')?.account_id ??
        (await this.models.current(client, owner)).preferences.primaryId
    if (!accountId || !modelId) throw new HttpError(409, 'employee_binding_missing')
    const account = await this.activeAccount(client, owner, team, accountId),
      model = await this.activeAccount(client, owner, team, modelId)
    if (account.kind !== 'account' || model.kind !== 'model' || !('provider' in model.settings))
      throw new HttpError(409, 'employee_binding_invalid')
    return { accountId, modelId, model: model.settings }
  }
  async requireAccount(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    id: string,
    kind: AccountDescriptor['kind'],
  ) {
    await requireTeam(client, owner, teamId)
    const account = await this.activeAccount(client, owner, teamId, id)
    if (account.kind !== kind) throw new HttpError(409, 'incompatible_binding')
    return account
  }
  private async resource(client: PoolClient, owner: TeamScope, teamId: string, id: string) {
    await requireTeam(client, owner, teamId)
    const row = (
      await client.query<{ definition: TeamResource }>(
        'SELECT v.definition FROM team_resources r JOIN team_versions v ON v.id=r.version_id WHERE r.id::text=$1 AND r.team_id=$2 FOR UPDATE OF r',
        [id, teamId],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'team_resource_missing')
    return row.definition
  }
  async bind(owner: TeamScope, teamId: string, id: string, kind: Kind, accountId: string | null) {
    return this.db.retryRolledBackTransaction((client) =>
      this.bindIn(client, owner, teamId, id, kind, accountId),
    )
  }
  async bindIn(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    id: string,
    kind: Kind,
    accountId: string | null,
  ) {
    await requireFormalTeam(client, owner, teamId)
    const r = await this.resource(client, owner, teamId, id)
    if (!required(r, kind === 'connection').includes(kind))
      throw new HttpError(409, 'incompatible_binding')
    const mcp =
      r.kind === 'application' && r.definition.transport === 'mcp' && kind === 'connection'
    if (accountId !== null) {
      const account = await this.activeAccount(client, owner, teamId, accountId)
      if (account.kind !== kind) throw new HttpError(409, 'incompatible_binding')
    } else if (kind !== 'model' && !mcp) throw new HttpError(409, 'incompatible_binding')
    if (mcp) {
      await client.query(
        'UPDATE employee_tool_grants SET revoked_at=clock_timestamp() WHERE application_id=$1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR mcp_connection_id IS DISTINCT FROM $2)',
        [id, accountId],
      )
      await client.query(
        'DELETE FROM team_mcp_catalogs WHERE application_id=$1 AND connection_id IS DISTINCT FROM $2::uuid',
        [id, accountId],
      )
      await appendWorkbenchChange(client, owner.workspace.id, {
        kind: 'mcpCatalogChanged',
        teamId,
        applicationId: id,
      })
    }
    if (accountId === null) {
      await client.query('DELETE FROM team_resource_bindings WHERE resource_id=$1 AND kind=$2', [
        id,
        kind,
      ])
      return { resourceId: id, kind, accountId }
    }
    await client.query(
      'INSERT INTO team_resource_bindings(resource_id,kind,account_id) VALUES($1,$2,$3) ON CONFLICT(resource_id,kind) DO UPDATE SET account_id=EXCLUDED.account_id',
      [id, kind, accountId],
    )
    return { resourceId: id, kind, accountId }
  }
  async readinessIn(client: PoolClient, owner: TeamScope, teamId: string) {
    await requireTeam(client, owner, teamId)
    const list = await this.resources.adopted(client, teamId)
    const entries = new Map(list.map((r) => [versionKey(r.resource), r]))
    const byId = new Map(list.map((r) => [r.id, r]))
    const handoffs = new Map(
      (
        await client.query<{ plan_id: string; resource_id: string; revision: number }>(
          `SELECT DISTINCT ON (h.plan_id) h.plan_id,e.resource_id,h.revision
           FROM work_plan_handoffs h JOIN team_resources p ON p.id=h.plan_id
           JOIN team_employees e ON e.id=h.employee_id AND e.team_id=p.team_id
           WHERE p.team_id=$1 ORDER BY h.plan_id,h.revision DESC`,
          [teamId],
        )
      ).rows.map((row) => [row.plan_id, row]),
    )
    const results = await client.query<{
      resource_id: string
      kind: Kind
      account_id: string
      active: boolean
    }>(
      `SELECT b.resource_id,b.kind,b.account_id,COALESCE(a.settings->'secret'->>'mode','none')<>'platform' OR c.id IS NOT NULL AND c.revoked_at IS NULL AS active FROM team_resource_bindings b JOIN team_resources r ON r.id=b.resource_id JOIN team_accounts a ON a.id=b.account_id LEFT JOIN bindable_credentials c ON c.id::text=a.settings->'secret'->>'credentialId' WHERE r.team_id=$1`,
      [teamId],
    )
    const bindings = new Map<string, Map<Kind, string>>()
    const explicitModels = new Map(
      results.rows
        .filter((row) => row.kind === 'model')
        .map((row) => [row.resource_id, row.account_id]),
    )
    const selected = await this.models.primary(client, owner)
    const inherited = selected?.available ? selected.id : undefined
    const inheritedModel = (row: Adopted) =>
      row.resource.kind === 'employee-template' &&
      row.resource.definition.needsModel &&
      !explicitModels.has(row.id)
        ? inherited
        : undefined
    for (const row of results.rows)
      if (row.active) {
        const map = bindings.get(row.resource_id) ?? new Map<Kind, string>()
        map.set(row.kind, row.account_id)
        bindings.set(row.resource_id, map)
      }
    const env = (
      await client.query<{ environment_id: string; node_id: string | null }>(
        `SELECT e.environment_id,n.node_id FROM team_environments e LEFT JOIN node_bindings n ON n.environment_id=e.environment_id AND n.team_id=e.team_id AND n.revoked_at IS NULL WHERE e.team_id=$1`,
        [teamId],
      )
    ).rows[0]
    const online = !!env?.node_id && this.isOnline(env.node_id)
    const configuredConnections = new Set(
      results.rows.filter((row) => row.kind === 'connection').map((row) => row.resource_id),
    )
    const catalogs = await client.query<{ application_id: string; local: boolean }>(
      `SELECT m.application_id,false AS local FROM team_mcp_catalogs m
       JOIN team_resources r ON r.id=m.application_id JOIN team_resource_bindings b ON b.resource_id=r.id AND b.kind='connection' AND b.account_id=m.connection_id
       WHERE r.team_id=$1 AND m.node_id=$2
       UNION ALL SELECT resource_id,true AS local FROM current_local_mcp_catalogs WHERE team_id=$1 AND node_id=$2`,
      [teamId, env?.node_id ?? null],
    )
    const checkedMcp = new Set(
      catalogs.rows.filter((row) => !row.local).map((row) => row.application_id),
    )
    const checkedPrograms = new Set(
      catalogs.rows.filter((row) => row.local).map((row) => row.application_id),
    )
    const directories = new Map(
      (
        await client.query<{ resource_id: string; edition_id: string }>(
          'SELECT resource_id,edition_id FROM bound_team_skill_directories WHERE team_id=$1',
          [teamId],
        )
      ).rows.map((row) => [row.resource_id, row.edition_id]),
    )
    const cache = new Map<string, string[]>()
    const reasons = (row: Adopted, trail: Set<string>): string[] => {
      if (trail.has(row.id)) return ['dependency_cycle']
      const previous = cache.get(row.id)
      if (previous) return previous
      const missing = new Set<string>(
        required(row.resource, configuredConnections.has(row.id))
          .filter((k) => !bindings.get(row.id)?.has(k) && !(k === 'model' && inheritedModel(row)))
          .map((k) => 'binding:' + k),
      )
      if (row.resource.kind === 'employee-template' && !online) missing.add('environment:offline')
      if (
        row.resource.kind === 'application' &&
        row.resource.definition.mcpTransport === 'stdio' &&
        row.resource.definition.program
      ) {
        if (checkedPrograms.has(row.id)) missing.delete('binding:program')
        else missing.add('mcp:catalog')
      }
      if (
        row.resource.kind === 'application' &&
        row.resource.definition.transport === 'mcp' &&
        (row.resource.definition.mcpTransport === 'streamable-http' ||
          configuredConnections.has(row.id)) &&
        !checkedMcp.has(row.id)
      )
        missing.add('mcp:catalog')
      if (
        row.resource.kind === 'skill' &&
        row.resource.definition.directory &&
        !directories.has(row.id)
      )
        missing.add('skill:directory')
      for (const dep of row.resource.dependencies.filter((d) => d.required)) {
        const handoff =
          row.resource.kind === 'plan' && dep.name === row.resource.definition.employee
            ? handoffs.get(row.id)
            : undefined
        const entry = handoff
          ? byId.get(handoff.resource_id)
          : entries.get(versionKey(dep.resource))
        const key = versionKey(entry?.resource ?? dep.resource)
        if (!entry || reasons(entry, new Set([...trail, row.id])).length)
          missing.add('dependency:' + key)
        if (
          row.resource.kind === 'plan' &&
          entry?.resource.kind === 'employee-template' &&
          !entry.enabled
        )
          missing.add('employee:paused')
      }
      const result = [...missing]
      cache.set(row.id, result)
      return result
    }
    return {
      environmentId: env?.environment_id ?? null,
      nodeId: env?.node_id ?? null,
      online,
      resources: list.map((row) => ({
        id: row.id,
        title: row.resource.title,
        kind: row.resource.kind,
        enabled: row.enabled,
        missing: reasons(row, new Set()),
        bindings: {
          ...Object.fromEntries(bindings.get(row.id) ?? []),
          ...(explicitModels.has(row.id) ? { model: explicitModels.get(row.id)! } : {}),
        },
        ...(handoffs.has(row.id) ? { assigneeRevision: handoffs.get(row.id)!.revision } : {}),
        ...(inheritedModel(row) ? { inheritedModelId: inheritedModel(row)! } : {}),
        ...(directories.has(row.id) ? { skillEditionId: directories.get(row.id)! } : {}),
      })),
    }
  }
  readiness(owner: TeamScope, teamId: string) {
    return this.db.transaction((client) => this.readinessIn(client, owner, teamId))
  }
  async searchableApplications(owner: TeamScope, query: string) {
    return this.db.transaction(async (client) => {
      const candidates = await client.query<{ id: string; name: string; resourceId: string }>(
        `SELECT t.id,t.name,r.id AS "resourceId" FROM visible_teams t JOIN workspaces w ON w.id=t.workspace_id
         JOIN team_resources r ON r.team_id=t.id JOIN team_versions v ON v.id=r.version_id
         WHERE w.id=$1 AND w.owner_id=$2 AND t.archived_at IS NULL AND NOT t.is_example
         AND r.kind='application' AND v.definition->'definition'->>'transport'='http'
         AND strpos(lower(concat_ws(' ',t.name,r.id::text,v.definition->>'title')),lower($3))>0`,
        [owner.workspace.id, owner.userId, query],
      )
      const teams = new Map<string, { name: string; resources: Set<string> }>()
      for (const row of candidates.rows) {
        let team = teams.get(row.id)
        if (!team) {
          team = { name: row.name, resources: new Set() }
          teams.set(row.id, team)
        }
        team.resources.add(row.resourceId)
      }
      const ready: { id: string; title: string; teamId: string; teamName: string }[] = []
      for (const [teamId, team] of teams) {
        const current = await this.readinessIn(client, owner, teamId)
        for (const entry of current.resources) {
          if (team.resources.has(entry.id) && applicationReady(current, entry))
            ready.push({ id: entry.id, title: entry.title, teamId, teamName: team.name })
        }
      }
      return ready
    })
  }
  enabled(owner: TeamScope, teamId: string, id: string, input: ResourceEnabledInput) {
    return this.db.transaction((client) => this.setEnabledIn(client, owner, teamId, id, input))
  }
  async setEnabledIn(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    id: string,
    { enabled: enable, timezone, initialTimezone, expectedAssigneeRevision }: ResourceEnabledInput,
    scheduleExpression?: string,
  ) {
    const r = await this.resource(client, owner, teamId, id)
    if (!['employee-template', 'plan'].includes(r.kind))
      throw new HttpError(409, 'resource_has_no_lifecycle')
    if (enable) {
      if (
        r.kind === 'plan' &&
        (
          await client.query(
            'SELECT 1 FROM team_resources WHERE id=$1 AND plan_archived_at IS NOT NULL',
            [id],
          )
        ).rowCount
      )
        throw new HttpError(409, 'plan_archived')
      const item = (await this.readinessIn(client, owner, teamId)).resources.find(
        (x) => x.id === id,
      )
      if (r.kind === 'plan' && (item?.assigneeRevision ?? 0) !== (expectedAssigneeRevision ?? 0))
        throw new HttpError(409, 'plan_assignee_changed')
      if (item?.missing.length) throw new HttpError(409, 'resource_not_ready')
    }
    const changed = await client.query(
      'UPDATE team_resources SET enabled=$2 WHERE id=$1 AND enabled<>$2',
      [id, enable],
    )
    if (changed.rowCount) {
      if (enable)
        await client.query('INSERT INTO team_resource_enabled_periods(resource_id) VALUES($1)', [
          id,
        ])
      else
        await client.query(
          'UPDATE team_resource_enabled_periods SET closed_at=clock_timestamp() WHERE resource_id=$1 AND closed_at IS NULL',
          [id],
        )
    }
    if (r.kind === 'employee-template') {
      const employee = (
        await client.query<{ id: string; status: string; retiring: boolean }>(
          'SELECT id,status,retirement_request IS NOT NULL AS retiring FROM team_employees WHERE resource_id=$1 FOR UPDATE',
          [id],
        )
      ).rows[0]
      const status = enable ? 'active' : 'paused'
      if (employee?.retiring && employee.status !== 'retired' && enable)
        throw new HttpError(409, 'employee_retiring')
      if (employee?.status === 'retired' && enable) throw new HttpError(409, 'employee_retired')
      if (employee && employee.status !== 'retired' && employee.status !== status) {
        await client.query(
          'UPDATE team_employees SET status=$2,lifecycle_revision=lifecycle_revision+1 WHERE id=$1',
          [employee.id, status],
        )
        if (!enable) await this.employeePaused(client, owner, employee.id)
        await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
        await appendWorkbenchChange(client, owner.workspace.id, {
          kind: 'conversationDirectoryChanged',
        })
      }
    }
    let cadenceChanged = false
    if (r.kind === 'plan' && r.definition.trigger === 'schedule') {
      const existing = await client.query<{ expression: string }>(
        'SELECT expression FROM work_plan_schedules WHERE plan_id=$1',
        [id],
      )
      cadenceChanged = await configurePlanSchedule(
        client,
        id,
        scheduleExpression ?? existing.rows[0]?.expression ?? r.definition.schedule!,
        enable,
        timezone,
        initialTimezone,
      )
    }
    if (r.kind === 'plan' && (changed.rowCount || cadenceChanged))
      await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
    return { id, enabled: enable }
  }
  async inspectGrant(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    employee: string,
    application: string,
    accountId: string,
    tool: string,
  ) {
    const resource = await this.resource(client, owner, teamId, application)
    if (resource.kind !== 'application') throw new HttpError(409, 'unknown_application_tool')
    const mcp = await observedMcpGrant(client, teamId, application, resource, tool, owner)
    if (!mcp && !resource.definition.tools.some((t) => t.key === tool))
      throw new HttpError(409, 'unknown_application_tool')
    const person = (
      await client.query<{ status: string; identity_id: string }>(
        'SELECT status,identity_id FROM team_employees WHERE id::text=$1 AND team_id=$2 FOR SHARE',
        [employee, teamId],
      )
    ).rows[0]
    if (!person) throw new HttpError(404, 'employee_not_found')
    const account = await this.activeAccount(client, owner, teamId, accountId)
    if (account.kind !== 'account') throw new HttpError(409, 'tool_account_required')
    return { ...person, mcp }
  }
  async grant(
    owner: TeamScope,
    teamId: string,
    employee: string,
    application: string,
    accountId: string,
    tool: string,
    expectedMcp?: McpToolIdentity,
  ) {
    return this.db.transaction((client) =>
      this.grantIn(client, owner, teamId, employee, application, accountId, tool, expectedMcp),
    )
  }
  async grantIn(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    employee: string,
    application: string,
    accountId: string,
    tool: string,
    expectedMcp?: McpToolIdentity,
  ) {
    const { mcp } = await this.inspectGrant(
      client,
      owner,
      teamId,
      employee,
      application,
      accountId,
      tool,
    )
    if (!sameMcpTool(mcp, expectedMcp)) throw new HttpError(409, 'mcp_tool_changed')
    if (mcp)
      await client.query(
        `UPDATE employee_tool_grants SET revoked_at=clock_timestamp() WHERE employee_id=$1 AND application_id=$2 AND account_id=$3 AND tool=$4 AND revoked_at IS NULL
        AND (mcp_connection_id IS DISTINCT FROM $5::uuid OR mcp_node_id IS DISTINCT FROM $6::uuid OR mcp_tool_digest IS DISTINCT FROM $7
          OR mcp_installation IS DISTINCT FROM $8::jsonb)`,
        [
          employee,
          application,
          accountId,
          tool,
          mcp.connectionId ?? null,
          mcp.nodeId,
          mcp.digest,
          mcp.installation ?? null,
        ],
      )
    const grant = (
      await client.query<{ id: string }>(
        `INSERT INTO employee_tool_grants(id,employee_id,application_id,account_id,tool,mcp_connection_id,mcp_node_id,mcp_tool_digest,mcp_installation) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
    ON CONFLICT(employee_id,application_id,account_id,tool) WHERE revoked_at IS NULL DO UPDATE SET tool=EXCLUDED.tool RETURNING id`,
        [
          randomUUID(),
          employee,
          application,
          accountId,
          tool,
          mcp?.connectionId ?? null,
          mcp?.nodeId ?? null,
          mcp?.digest ?? null,
          mcp?.installation ?? null,
        ],
      )
    ).rows[0]!
    if (mcp)
      await appendWorkbenchChange(client, owner.workspace.id, {
        kind: 'mcpCatalogChanged',
        teamId,
        applicationId: application,
      })
    return grant
  }
  async revoke(owner: TeamScope, teamId: string, employee: string, id: string) {
    return this.db.transaction((client) => this.revokeIn(client, owner, teamId, employee, id))
  }
  async revokeIn(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    employee: string,
    id: string,
  ) {
    await requireTeam(client, owner, teamId)
    const updated = await client.query<{
      application_id: string
      mcp_node_id: string | null
    }>(
      'UPDATE employee_tool_grants g SET revoked_at=COALESCE(revoked_at,now()) FROM team_employees e WHERE g.id::text=$1 AND g.employee_id=e.id AND e.id::text=$2 AND e.team_id=$3 RETURNING g.application_id,g.mcp_node_id',
      [id, employee, teamId],
    )
    if (!updated.rowCount) throw new HttpError(404, 'grant_missing')
    const grant = updated.rows[0]!
    if (grant.mcp_node_id)
      await appendWorkbenchChange(client, owner.workspace.id, {
        kind: 'mcpCatalogChanged',
        teamId,
        applicationId: grant.application_id,
      })
    return { id, revoked: true }
  }
  async grants(owner: TeamScope, teamId: string, employee: string) {
    return this.db.transaction(async (client) => {
      await requireTeam(client, owner, teamId)
      if (
        !(
          await client.query('SELECT id FROM team_employees WHERE id::text=$1 AND team_id=$2', [
            employee,
            teamId,
          ])
        ).rowCount
      )
        throw new HttpError(404, 'employee_not_found')
      return (
        await client.query(
          'SELECT id,application_id AS "applicationId",account_id AS "accountId",tool,revoked_at AS "revokedAt",ARRAY(SELECT g.connection_id FROM application_connection_grants g WHERE g.grant_id=employee_tool_grants.id ORDER BY g.connection_id) AS "connectionIds" FROM employee_tool_grants WHERE employee_id=$1 ORDER BY tool,id',
          [employee],
        )
      ).rows
    })
  }
  check(
    owner: TeamScope,
    teamId: string,
    employee: string,
    application: string,
    accountId: string,
    tool: string,
  ) {
    return this.db.transaction((client) =>
      this.authorize(client, owner, teamId, employee, application, accountId, tool),
    )
  }
  async authorizedGrant(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    employee: string,
    application: string,
    accountId: string,
    tool: string,
  ) {
    return this.checkGrant(client, owner, teamId, employee, application, accountId, tool, true)
  }
  async configuredGrant(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    employee: string,
    application: string,
    accountId: string,
    tool: string,
  ) {
    return this.checkGrant(client, owner, teamId, employee, application, accountId, tool, false)
  }
  private async checkGrant(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    employee: string,
    application: string,
    accountId: string,
    tool: string,
    active: boolean,
  ) {
    const p = await this.inspectGrant(client, owner, teamId, employee, application, accountId, tool)
    const grant = (
      await client.query<{ id: string }>(
        'SELECT id FROM employee_tool_grants WHERE employee_id=$1 AND application_id=$2 AND account_id=$3 AND tool=$4 AND revoked_at IS NULL AND mcp_connection_id IS NOT DISTINCT FROM $5::uuid AND mcp_node_id IS NOT DISTINCT FROM $6::uuid AND mcp_tool_digest IS NOT DISTINCT FROM $7 AND mcp_installation IS NOT DISTINCT FROM $8::jsonb FOR SHARE',
        [
          employee,
          application,
          accountId,
          tool,
          p.mcp?.connectionId ?? null,
          p.mcp?.nodeId ?? null,
          p.mcp?.digest ?? null,
          p.mcp?.installation ?? null,
        ],
      )
    ).rows[0]
    if (!grant || p.status === 'retired' || (active && p.status !== 'active'))
      throw new HttpError(403, 'employee_tool_not_authorized')
    return {
      grantId: grant.id,
      employeeId: employee,
      identityId: p.identity_id,
      teamId,
      accountId,
      tool,
    }
  }
  async authorize(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    employee: string,
    application: string,
    accountId: string,
    tool: string,
  ) {
    const grant = await this.authorizedGrant(
      client,
      owner,
      teamId,
      employee,
      application,
      accountId,
      tool,
    )
    const ready = await this.readinessIn(client, owner, teamId)
    if (
      !applicationReady(
        ready,
        ready.resources.find((x) => x.id === application),
      )
    )
      throw new HttpError(409, 'tool_not_ready')
    return { ...grant, environmentId: ready.environmentId }
  }
}
