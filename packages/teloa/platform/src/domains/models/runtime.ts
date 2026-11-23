import type { KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { ModelConfiguration } from '@teloa/protocol'
import { personalModelInput, sealScopedInput, type RuntimeModel } from '@teloa/protocol/node'
import type { PlatformCredentials } from '../credentials/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { personalInput } from '../executions/index.ts'
import { HttpError } from '../http/index.ts'

/** Reveal a platform credential only inside preparation of an authorized Node's encrypted response. */
export function withRuntimeModel<T>(
  credentials: PlatformCredentials,
  c: PoolClient,
  owner: TeamScope,
  team: string | null,
  settings: ModelConfiguration,
  consume: (model: RuntimeModel) => Promise<T>,
) {
  const use = (secret: RuntimeModel['secret']) =>
    consume({
      provider: settings.provider,
      name: settings.model,
      ...(settings.url ? { url: settings.url } : {}),
      secret,
    })
  return settings.secret.mode === 'platform'
    ? credentials.use(c, owner, team, settings.secret.credentialId, (value) =>
        use({ mode: 'value', value }),
      )
    : use(settings.secret)
}

export const personalModelPlugin = {
  inject: ['http', 'database', 'workspaceModels', 'credentials', 'teamAccess'],
  apply(ctx: Context, options: { key: KeyObject }) {
    ctx.http.route(ctx, 'POST', '/node/executions/:id/model', ({ request, params }) =>
      personalInput(
        ctx.database,
        options.key,
        request,
        params.id!,
        'model',
        async (c, row, recipient) => {
          if (!row.model) throw new HttpError(404, 'execution_model_unconfigured')
          const owner = { userId: row.owner, workspace: { id: row.workspace } },
            accountId = row.model
          const settings =
            row.team && row.employee
              ? (await ctx.teamAccess.employeeAccounts(c, owner, row.team, row.employee, accountId))
                  .model
              : await ctx.workspaceModels.resolve(c, owner, accountId)
          return withRuntimeModel(ctx.credentials, c, owner, row.team, settings, (model) =>
            sealScopedInput(recipient, personalModelInput, {
              executionId: params.id!,
              conversationId: row.conversation,
              nodeId: row.node,
              accountId,
              expiresAt: new Date(Date.now() + 60000).toISOString(),
              model,
            }),
          )
        },
      ),
    )
  },
}
