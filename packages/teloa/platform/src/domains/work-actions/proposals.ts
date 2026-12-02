import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  versionKey,
  type AssignmentSummary,
  type WorkActionChoice,
  type RequestWorkAction,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { assignmentConnection, requireGrantConnection } from '../team-access/index.ts'
import { HttpError } from '../http/index.ts'
import type { Adopted } from '../resources/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { checkActionRecord, checkParameters } from './conditions.ts'
import { mcpCredentialSource, requireMcpActionContract } from '../mcp-tools/index.ts'

function applicationActions(resources: Adopted[]) {
  const byVersion = new Map(resources.map((r) => [versionKey(r.resource), r]))
  return resources.flatMap((action) => {
    const def = action.resource
    if (def.kind !== 'business-action' || !def.definition.application || !def.definition.tool)
      return []
    const dependency = def.dependencies.find((d) => d.name === def.definition.application)
    const app = dependency && byVersion.get(versionKey(dependency.resource))
    const appDef = app?.resource
    const tool =
      appDef?.kind === 'application'
        ? appDef.definition.tools.find((t) => t.key === def.definition.tool && t.action === 'write')
        : undefined
    const lookup = tool?.lookup
    const supported = !!(
      app &&
      appDef?.kind === 'application' &&
      ((appDef.definition.transport === 'http' &&
        ['none', 'bearer', 'oauth'].includes(appDef.definition.authentication)) ||
        (appDef.definition.transport === 'mcp' &&
          appDef.definition.mcpTransport !== 'stdio' &&
          appDef.definition.authentication !== 'local-account')) &&
      lookup &&
      appDef.definition.tools.some((t) => t.key === lookup && t.action === 'read') &&
      def.definition.confirmation === 'per-call'
    )
    return [
      {
        action,
        app,
        tool: def.definition.tool,
        lookup: lookup ?? '',
        supported,
        definition: def.definition,
      },
    ]
  })
}
type Choice = ReturnType<typeof applicationActions>[number]
type Origin = { kind: 'owner' | 'employee'; id: string }
function requestDigest(task: AssignmentSummary, input: RequestWorkAction, origin: Origin) {
  return sha256(canonicalJson({ team: task.teamId, task: task.taskId, input, origin }))
}

export class WorkActions {
  readonly ctx: Context
  constructor(ctx: Context) {
    this.ctx = ctx
  }
  private async target(
    client: PoolClient,
    owner: TeamScope,
    task: AssignmentSummary,
    choice: Choice,
  ) {
    if (!choice.supported || !choice.app) throw new HttpError(409, 'action_adapter_unavailable')
    if (!task.recordId) throw new HttpError(409, 'action_record_required')
    if (task.ownerHandles || ['paused', 'cancelled'].includes(task.state))
      throw new HttpError(409, 'employee_not_handling_work')
    await this.ctx.workDeliveries.task(client, owner, task.teamId, task.taskId, task.employeeId)
    await checkActionRecord(client, task.teamId, task.recordId, choice.definition.conditions)
    const binding = (
      await client.query<{
        employee_name: string
        account_id: string
        connection_id: string
        node_id: string
        environment_id: string
      }>(
        `SELECT p.name AS employee_name,ab.account_id,cb.account_id AS connection_id,n.node_id,n.environment_id
      FROM team_employees p JOIN team_resource_bindings ab ON ab.resource_id=p.resource_id AND ab.kind='account'
      JOIN team_resource_bindings cb ON cb.resource_id=$3 AND cb.kind='connection'
      JOIN team_environments env ON env.team_id=p.team_id JOIN node_bindings n ON n.environment_id=env.environment_id AND n.team_id=env.team_id AND n.revoked_at IS NULL
      WHERE p.id=$1 AND p.team_id=$2 FOR SHARE OF ab,cb,n`,
        [task.employeeId, task.teamId, choice.app.id],
      )
    ).rows[0]
    const selected = await assignmentConnection(client, task.taskId, choice.app.id)
    const connectionId = selected ?? binding?.connection_id
    if (!binding || !connectionId) throw new HttpError(409, 'action_connection_required')
    if (!this.ctx.nodes?.supportsTeamActions(binding.node_id))
      throw new HttpError(409, 'team_application_node_required')
    const check = (tool: string) =>
      this.ctx.teamAccess.authorize(
        client,
        owner,
        task.teamId,
        task.employeeId,
        choice.app!.id,
        binding.account_id,
        tool,
      )
    const write = await check(choice.tool)
    const lookup = await check(choice.lookup)
    await requireGrantConnection(client, write.grantId, connectionId, binding.connection_id)
    await requireGrantConnection(client, lookup.grantId, connectionId, binding.connection_id)
    const definition = choice.app.resource
    const remoteMcp = definition.kind === 'application' && definition.definition.transport === 'mcp'
    if (remoteMcp) {
      if (!this.ctx.nodes.supportsMcpActions(binding.node_id))
        throw new HttpError(409, 'team_mcp_action_node_required')
      await requireMcpActionContract(
        client,
        choice.app.id,
        connectionId,
        binding.node_id,
        choice.tool,
        choice.lookup,
      )
    }
    const connection = await this.ctx.teamAccess.requireAccount(
      client,
      owner,
      task.teamId,
      connectionId,
      'connection',
    )
    const account = await this.ctx.teamAccess.requireAccount(
      client,
      owner,
      task.teamId,
      binding.account_id,
      'account',
    )
    if (definition.kind === 'application' && definition.definition.authentication === 'oauth') {
      if (
        !('url' in connection.settings) ||
        !connection.settings.url ||
        !(await this.ctx.applicationOAuth.ready(
          client,
          {
            team: task.teamId,
            app: choice.app.id,
            connection: connectionId,
            identity: binding.account_id,
          },
          connection.settings.url,
        ))
      )
        throw new HttpError(409, 'oauth_login_required')
    } else if (remoteMcp && !mcpCredentialSource(definition, account.settings))
      throw new HttpError(409, 'mcp_employee_credential_required')
    return {
      binding: { ...binding, connection_id: connectionId },
      alternateConnection: connectionId !== binding.connection_id,
      grantId: write.grantId,
      mcpLookupGrantId: remoteMcp ? lookup.grantId : null,
      connection,
      account,
      app: choice.app,
    }
  }
  async choices(
    client: PoolClient,
    owner: TeamScope,
    task: AssignmentSummary,
  ): Promise<WorkActionChoice[]> {
    const result: WorkActionChoice[] = []
    if (!task.recordId) return result
    for (const choice of applicationActions(
      await this.ctx.teamResources.adopted(client, task.teamId),
    )) {
      let reason: string | null = null
      try {
        await this.target(client, owner, task, choice)
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        reason = error.message
      }
      result.push({
        id: choice.action.id,
        title: choice.action.resource.title,
        application: choice.app?.resource.title ?? '',
        tool: choice.tool,
        lookup: choice.lookup,
        available: reason === null,
        reason,
        ...(choice.definition.parameters ? { parameters: choice.definition.parameters } : {}),
      })
    }
    return result
  }
  private async choiceFor(
    client: PoolClient,
    task: AssignmentSummary,
    input: RequestWorkAction,
    origin: Origin,
  ) {
    const choice = applicationActions(
      await this.ctx.teamResources.adopted(client, task.teamId),
    ).find((row) => row.action.id === input.actionId)
    if (!choice) throw new HttpError(404, 'work_action_missing')
    checkParameters(choice.definition.parameters, input.parameters)
    if (origin.kind === 'employee' && origin.id !== task.employeeId)
      throw new HttpError(403, 'work_handler_required')
    return choice
  }
  private async recorded(
    client: PoolClient,
    owner: TeamScope,
    task: AssignmentSummary,
    input: RequestWorkAction,
    origin: Origin,
  ) {
    const row = (
      await client.query<{ same_request: boolean; input_digest: string; approval_id: string }>(
        `SELECT b.request_id=$2 AS same_request,b.input_digest,a.id AS approval_id
       FROM work_action_calls b JOIN work_operations o ON o.id=b.operation_id
       JOIN work_approvals a ON a.operation_id=o.id WHERE b.team_id=$1
       AND (b.request_id=$2 OR (b.task_id=$3 AND b.action_id=$4 AND o.state<>'cancelled'))
       ORDER BY (b.request_id=$2) DESC,b.created_at LIMIT 1`,
        [task.teamId, input.requestId, task.taskId, input.actionId],
      )
    ).rows[0]
    if (!row) return
    if (row.same_request) {
      if (row.input_digest !== requestDigest(task, input, origin))
        throw new HttpError(409, 'work_action_request_changed')
      return this.ctx.approvals.readForReplay(client, owner, row.approval_id)
    }
    await this.choiceFor(client, task, input, origin)
    throw new HttpError(409, 'work_action_already_requested')
  }
  async requestByOwner(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    id: string,
    input: RequestWorkAction,
  ) {
    const origin: Origin = { kind: 'owner', id: owner.userId }
    const task = await this.ctx.workDeliveries.task(client, owner, team, id, null)
    // A writer can hold this task while it waits on the source. A committed decision is already readable.
    const prior = await this.recorded(client, owner, task, input, origin)
    if (prior) return prior
    const current = await this.ctx.workDeliveries.task(client, owner, team, id, null, true)
    return this.propose(client, owner, current, input, origin)
  }
  async propose(
    client: PoolClient,
    owner: TeamScope,
    task: AssignmentSummary,
    input: RequestWorkAction,
    origin: Origin,
  ) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,105))', [
      task.teamId + ':' + input.requestId,
    ])
    // New work has acquired the task and request locks. Check again for a concurrent winner.
    const prior = await this.recorded(client, owner, task, input, origin)
    if (prior) return prior
    const choice = await this.choiceFor(client, task, input, origin)
    const { binding, grantId, mcpLookupGrantId, connection, account, app, alternateConnection } =
      await this.target(client, owner, task, choice)
    if (!task.factId) throw new HttpError(409, 'action_record_required')
    const fact = await this.ctx.businessRecords.fact(client, owner, task.teamId, task.factId)
    const source = {
      teamId: task.teamId,
      recordId: fact.recordId,
      recordVersionId: fact.recordVersionId,
      factId: fact.id,
      actionId: choice.action.id,
      employeeId: task.employeeId,
      requestedBy: { ...origin, name: origin.kind === 'employee' ? binding.employee_name : null },
      application: app.resource.title,
      account: account.name,
      connection: connection.name,
    }
    const parameters = {
      source: {
        teamId: task.teamId,
        taskId: task.taskId,
        recordId: fact.recordId,
        sourceId: fact.sourceId,
        externalId: fact.externalId,
        versionId: fact.recordVersionId,
      },
      content: input.parameters,
    }
    return this.ctx.approvals.openOperation(
      client,
      owner,
      task.conversationId,
      { requestId: randomUUID(), grantId, title: choice.action.resource.title, parameters },
      {
        tool: app.resource.key,
        action: choice.tool,
        target: binding.connection_id,
        account: binding.account_id,
        node_id: binding.node_id,
        environment_id: binding.environment_id,
        team_id: task.teamId,
      },
      {
        taskId: task.taskId,
        teamId: task.teamId,
        actionId: choice.action.id,
        actionVersion: choice.action.versionId,
        applicationId: app.id,
        applicationVersion: app.versionId,
        employeeId: task.employeeId,
        connectionId: binding.connection_id,
        accountId: binding.account_id,
        lookupTool: choice.lookup,
        mcpLookupGrantId,
        alternateConnection,
        origin,
        source,
        requestId: input.requestId,
        inputDigest: requestDigest(task, input, origin),
      },
    )
  }
}
