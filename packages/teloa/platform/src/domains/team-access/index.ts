import { z } from 'zod'
import { setGrantConnection } from './application-connections.ts'
import type { PoolClient } from 'pg'
import type { TeamScope } from '../teams/index.ts'
import type { Context } from 'cordis'
import { registerCredentialConnections } from './credential-connections.ts'
import { mountEmployeeRetirement } from './employee-retirement.ts'
import { mountEmployeeLifecycle } from './employee-lifecycle.ts'
import { mountTeamResumePreview } from './resume-preview.ts'
import { registerModelProfiles } from '../models/index.ts'
import { accountDescriptor, enabledInput, employeeGrant, readinessBinding } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { TeamAccess } from './store.ts'
import { mountDialogueGrants } from './dialogue-grants.ts'
export { TeamAccess } from './store.ts'
export {
  applicationConnectionOptions,
  requireApplicationConnectionChoices,
  originalTurnConnections,
  pinAssignmentConnections,
  assignmentConnection,
  requireGrantConnection,
} from './application-connections.ts'
declare module 'cordis' {
  interface Events {
    'employee-paused': (client: PoolClient, owner: TeamScope, employeeId: string) => Promise<void>
  }
  interface Context {
    teamAccess: TeamAccess
  }
}
export const teamAccessPlugin = {
  inject: {
    credentials: { required: true },
    database: { required: true },
    identity: { required: true },
    http: { required: true },
    teamResources: { required: true },
    workspaceModels: { required: true },
    nodes: { required: false },
  },
  apply(ctx: Context, options: { nativeStateDirectory?: string } = {}) {
    registerCredentialConnections(ctx)
    registerModelProfiles(ctx)
    const access = new TeamAccess(
      ctx.database,
      ctx.teamResources,
      ctx.workspaceModels,
      (id) => ctx.nodes?.online(id) ?? false,
      (client, owner, employeeId) => ctx.parallel('employee-paused', client, owner, employeeId),
    )
    ctx.set('teamAccess', access)
    mountEmployeeLifecycle(ctx, access)
    mountEmployeeRetirement(ctx, access)
    mountTeamResumePreview(ctx, access)
    mountDialogueGrants(ctx, access)
    ctx.http.route(ctx, 'GET', '/api/teams/:team/readiness', async ({ request, params, url }) => {
      const readiness = await access.readiness(
        await ctx.identity.requireOwnerView(request, url),
        params.team!,
      )
      if (!options.nativeStateDirectory) return readiness
      return {
        ...readiness,
        nativeInstallation: {
          directory: options.nativeStateDirectory,
          shell: process.platform === 'win32' ? 'powershell' : 'posix',
        },
      }
    })
    ctx.http.route(ctx, 'GET', '/api/teams/:team/accounts', async ({ request, params, url }) => ({
      accounts: await access.accounts(
        await ctx.identity.requireOwnerView(request, url),
        params.team!,
      ),
    }))
    ctx.http.route(ctx, 'POST', '/api/accounts', async ({ request, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = accountDescriptor.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(400, 'invalid_account')
      return access.addAccount(owner, input.data)
    })
    ctx.http.route(
      ctx,
      'PUT',
      '/api/teams/:team/resources/:id/bindings',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.requireOwnerView(request, url),
          input = readinessBinding.safeParse(await jsonBody(request))
        if (!input.success) throw new HttpError(400, 'invalid_binding')
        return access.bind(owner, params.team!, params.id!, input.data.type, input.data.reference)
      },
    )
    ctx.http.route(
      ctx,
      'PUT',
      '/api/teams/:team/resources/:id/enabled',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.requireOwnerView(request, url),
          input = enabledInput.safeParse(await jsonBody(request))
        if (!input.success) throw new HttpError(400, 'invalid_resource_state')
        return access.enabled(owner, params.team!, params.id!, input.data)
      },
    )
    ctx.http.route(
      ctx,
      'POST',
      '/api/teams/:team/employees/:id/grants',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.requireOwnerView(request, url),
          input = employeeGrant.safeParse(await jsonBody(request))
        if (!input.success) throw new HttpError(400, 'invalid_employee_grant')
        return access.grant(
          owner,
          params.team!,
          params.id!,
          input.data.applicationId,
          input.data.accountId,
          input.data.tool,
          input.data.mcp,
        )
      },
    )
    ctx.http.route(
      ctx,
      'PUT',
      '/api/teams/:team/employees/:id/grants/:grant/connections/:connection',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.requireOwnerView(request, url)
        const input = z.strictObject({ allowed: z.boolean() }).safeParse(await jsonBody(request))
        if (
          !input.success ||
          ![params.team, params.id, params.grant, params.connection].every(
            (value) => z.uuid().safeParse(value).success,
          )
        )
          throw new HttpError(422, 'invalid_application_connection_grant')
        return ctx.database.retryRolledBackTransaction((c) =>
          setGrantConnection(c, owner, access, {
            team: params.team!,
            employee: params.id!,
            grant: params.grant!,
            connection: params.connection!,
            allowed: input.data.allowed,
          }),
        )
      },
    )
    ctx.http.route(
      ctx,
      'DELETE',
      '/api/teams/:team/employees/:id/grants/:grant',
      async ({ request, params, url }) =>
        access.revoke(
          await ctx.identity.requireOwnerView(request, url),
          params.team!,
          params.id!,
          params.grant!,
        ),
    )
    ctx.http.route(
      ctx,
      'GET',
      '/api/teams/:team/employees/:id/grants',
      async ({ request, params, url }) => ({
        grants: await access.grants(
          await ctx.identity.requireOwnerView(request, url),
          params.team!,
          params.id!,
        ),
      }),
    )
    ctx.http.route(
      ctx,
      'POST',
      '/api/teams/:team/employees/:id/tools/check',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.requireOwnerView(request, url),
          input = employeeGrant.safeParse(await jsonBody(request))
        if (!input.success) throw new HttpError(400, 'invalid_employee_tool')
        return access.check(
          owner,
          params.team!,
          params.id!,
          input.data.applicationId,
          input.data.accountId,
          input.data.tool,
        )
      },
    )
  },
}
