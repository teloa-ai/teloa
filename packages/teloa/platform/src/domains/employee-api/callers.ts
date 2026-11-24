import { randomBytes, randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  CallerEmployee,
  CallerIssue,
  CallerPermission,
  CreateCaller,
  EmployeeCaller,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'

const callerFields = `c.id,c.revision,c.name,c.permissions,c.delivery,c.max_concurrent AS "maxConcurrent",
  c.webhook_url AS "webhookUrl",c.expires_at AS "expiresAt",c.revoked_at AS "revokedAt",c.created_at AS "createdAt"`
export const roleVersionLabel =
  "v.version || CASE WHEN ed.id IS NULL THEN '' WHEN strpos(v.version,'+')>0 THEN '.employee.'||ed.revision ELSE '+employee.'||ed.revision END"
const grantedVersion =
  ' JOIN team_versions v ON v.id=g.version_id LEFT JOIN employee_profile_editions ed ON ed.id=g.role_version_id AND ed.employee_id=e.id '
const offeredEmployees = `SELECT e.id,e.name,t.id AS "teamId",t.name AS "teamName",
  coalesce(ed.id,v.id) AS "versionId",${roleVersionLabel} AS version,(e.status='active' AND e.retirement_request IS NULL AND r.enabled AND t.archived_at IS NULL AND t.removed_at IS NULL AND r.version_id=v.id AND e.role_version_id IS NOT DISTINCT FROM ed.id) AS active
  FROM team_employees e JOIN teams t ON t.id=e.team_id JOIN team_resources r ON r.id=e.resource_id`
const newKey = () => 'teloa_api_' + randomBytes(32).toString('base64url')
export interface CallerIdentity extends TeamScope {
  id: string
  delivery: EmployeeCaller['delivery']
  maxConcurrent: number
  permissions: CallerPermission[]
}

/** The owner's session manages a caller. Only that caller's bearer key authorizes external requests. */
export class EmployeeCallers {
  constructor(private readonly ctx: Context) {}
  private async configured(client: PoolClient, workspace: string, id: string | null) {
    return (
      await client.query<EmployeeCaller>(
        'SELECT ' +
          callerFields +
          ", COALESCE(grants.employees,'[]'::jsonb) AS employees FROM employee_api_callers c " +
          'LEFT JOIN LATERAL (SELECT jsonb_agg(to_jsonb(offered) ORDER BY offered."teamName",offered.name,offered.id) AS employees FROM (' +
          offeredEmployees +
          ' JOIN employee_api_grants g ON g.employee_id=e.id AND g.caller_id=c.id ' +
          grantedVersion +
          'WHERE t.workspace_id=c.workspace_id) offered) grants ON true WHERE c.workspace_id=$1 AND ($2::text IS NULL OR c.id::text=$2) ORDER BY c.created_at DESC,c.id',
        [workspace, id],
      )
    ).rows
  }
  private async summary(client: PoolClient, workspace: string, id: string) {
    const caller = (await this.configured(client, workspace, id))[0]
    if (!caller) throw new HttpError(404, 'caller_not_found')
    return caller
  }
  async employees(client: PoolClient, workspace: string, callerId?: string) {
    const grants = callerId
      ? ' JOIN employee_api_grants g ON g.employee_id=e.id AND g.caller_id=$2 ' + grantedVersion
      : ' JOIN team_versions v ON v.id=r.version_id LEFT JOIN employee_profile_editions ed ON ed.id=e.role_version_id AND ed.employee_id=e.id '
    return (
      await client.query<CallerEmployee>(
        offeredEmployees +
          grants +
          'WHERE t.workspace_id=$1 AND NOT t.is_example ' +
          (callerId ? '' : 'AND t.removed_at IS NULL AND t.archived_at IS NULL ') +
          'ORDER BY t.name,e.name,e.id',
        callerId ? [workspace, callerId] : [workspace],
      )
    ).rows
  }
  async directory(scope: TeamScope) {
    return this.ctx.database.transaction(async (client) => {
      return {
        items: await this.configured(client, scope.workspace.id, null),
        employees: await this.employees(client, scope.workspace.id),
      }
    })
  }
  async create(scope: TeamScope, input: CreateCaller): Promise<CallerIssue> {
    return this.ctx.database.transaction(async (client) => {
      const signature = sha256(canonicalJson(input))
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,146))', [
        scope.workspace.id + input.requestId,
      ])
      const prior = (
        await client.query<{ id: string; input_digest: string }>(
          'SELECT id,input_digest FROM employee_api_callers WHERE workspace_id=$1 AND request_id=$2',
          [scope.workspace.id, input.requestId],
        )
      ).rows[0]
      if (prior) {
        if (prior.input_digest !== signature) throw new HttpError(409, 'caller_request_changed')
        // A lost creation response can be recovered by rotating the secret once.
        return { caller: await this.summary(client, scope.workspace.id, prior.id) }
      }
      const id = randomUUID(),
        apiKey = newKey()
      const signingSecret = input.webhookUrl ? randomBytes(32).toString('base64url') : undefined
      const credential = signingSecret
        ? await this.ctx.credentials.addWebhookKey(client, scope, id, signingSecret)
        : null
      await client.query(
        `INSERT INTO employee_api_callers(id,workspace_id,request_id,input_digest,name,token_hash,permissions,delivery,max_concurrent,expires_at,webhook_url,signing_credential)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,clock_timestamp()+make_interval(days=>$10),$11,$12)`,
        [
          id,
          scope.workspace.id,
          input.requestId,
          signature,
          input.name,
          sha256(apiKey),
          input.permissions,
          input.delivery,
          input.maxConcurrent,
          input.expiresInDays,
          input.webhookUrl ?? null,
          credential,
        ],
      )
      for (const grant of input.employees) {
        const row = await client.query(
          `INSERT INTO employee_api_grants(caller_id,employee_id,version_id,role_version_id)
          SELECT $1,e.id,r.version_id,e.role_version_id FROM team_employees e JOIN team_resources r ON r.id=e.resource_id JOIN visible_teams t ON t.id=e.team_id
          WHERE e.id=$2 AND coalesce(e.role_version_id,r.version_id)=$3 AND t.workspace_id=$4 AND NOT t.is_example AND t.archived_at IS NULL AND e.status='active' AND e.retirement_request IS NULL AND r.enabled
          FOR SHARE OF e,r`,
          [id, grant.id, grant.versionId, scope.workspace.id],
        )
        if (!row.rowCount) throw new HttpError(409, 'caller_employee_changed')
      }
      return {
        caller: await this.summary(client, scope.workspace.id, id),
        apiKey,
        ...(signingSecret ? { signingSecret } : {}),
      }
    })
  }
  async change(
    scope: TeamScope,
    id: string,
    revision: number,
    action: 'rotate' | 'revoke',
  ): Promise<CallerIssue> {
    return this.ctx.database.transaction(async (client) => {
      const row = (
        await client.query<{
          revision: number
          expired: boolean
          revoked: boolean
          signing: string | null
        }>(
          `SELECT revision,expires_at<=clock_timestamp() AS expired,revoked_at IS NOT NULL AS revoked,signing_credential AS signing
         FROM employee_api_callers WHERE workspace_id=$1 AND id::text=$2 FOR UPDATE`,
          [scope.workspace.id, id],
        )
      ).rows[0]
      if (!row) throw new HttpError(404, 'caller_not_found')
      if (action === 'revoke' && row.revoked)
        return { caller: await this.summary(client, scope.workspace.id, id) }
      if (row.revoked || row.revision !== revision || (action === 'rotate' && row.expired))
        throw new HttpError(409, 'caller_changed')
      let apiKey: string | undefined, signingSecret: string | undefined
      if (action === 'rotate') {
        apiKey = newKey()
        signingSecret = row.signing ? randomBytes(32).toString('base64url') : undefined
        const key = signingSecret
          ? await this.ctx.credentials.addWebhookKey(client, scope, id, signingSecret)
          : null
        await client.query(
          'UPDATE employee_api_callers SET token_hash=$2,signing_credential=$3,revision=revision+1 WHERE id=$1',
          [id, sha256(apiKey), key],
        )
      } else
        await client.query(
          'UPDATE employee_api_callers SET revoked_at=clock_timestamp(),revision=revision+1 WHERE id=$1',
          [id],
        )
      if (row.signing)
        await client.query(
          "UPDATE platform_credentials SET revoked_at=clock_timestamp(),version=version+1 WHERE id=$1 AND purpose='caller-webhook'",
          [row.signing],
        )
      return {
        caller: await this.summary(client, scope.workspace.id, id),
        ...(apiKey ? { apiKey } : {}),
        ...(signingSecret ? { signingSecret } : {}),
      }
    })
  }
  async authenticate(
    client: PoolClient,
    request: IncomingMessage,
    permission: CallerPermission,
    mutate = false,
  ): Promise<CallerIdentity> {
    const matched = /^Bearer (teloa_api_[\w-]{43})$/.exec(request.headers.authorization ?? '')
    if (!matched) throw new HttpError(401, 'invalid_caller')
    const caller = (
      await client.query<CallerIdentity>(
        `SELECT c.id,w.owner_id AS "userId",jsonb_build_object('id',w.id) AS workspace,c.delivery,c.max_concurrent AS "maxConcurrent",c.permissions
       FROM employee_api_callers c JOIN workspaces w ON w.id=c.workspace_id
       WHERE c.token_hash=$1 AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp() ` +
          (mutate ? 'FOR UPDATE OF c' : 'FOR SHARE OF c'),
        [sha256(matched[1]!)],
      )
    ).rows[0]
    if (!caller) throw new HttpError(401, 'invalid_caller')
    if (!caller.permissions.includes(permission))
      throw new HttpError(403, 'caller_permission_required')
    return caller
  }
}
