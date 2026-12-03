import type { KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { ModelConfiguration, ModelRoute } from '@teloa/protocol'
import { personalModelInput, sealScopedInput, type RuntimeModel } from '@teloa/protocol/node'
import type { PlatformCredentials } from '../credentials/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'

/** These routes cannot be represented by the original two-provider Node contract. */
export function needsModelProvider(route: ModelRoute) {
  return (
    (route.provider !== 'dsh-default' && route.provider !== 'openai-compatible') ||
    !!route.headers ||
    (!!route.api && route.api !== 'openai-completions')
  )
}

/** Reveal a platform credential only inside preparation of an authorized Node's encrypted response. */
export function withRuntimeModel<T>(
  credentials: PlatformCredentials,
  c: PoolClient,
  owner: TeamScope,
  team: string | null,
  settings: ModelConfiguration,
  supportsProviders: boolean,
  consume: (model: RuntimeModel) => Promise<T>,
) {
  if (!supportsProviders && needsModelProvider(settings))
    throw new HttpError(409, 'node_model_capability_required')
  const use = (secret: RuntimeModel['secret']) =>
    consume({
      provider: settings.provider,
      name: settings.model,
      ...(settings.url ? { url: settings.url } : {}),
      ...(settings.api && settings.api !== 'openai-completions' ? { api: settings.api } : {}),
      ...(settings.region ? { region: settings.region } : {}),
      ...(settings.headers ? { headers: settings.headers } : {}),
      secret,
    })
  return settings.secret.mode === 'platform'
    ? credentials.useModel(c, owner, team, settings.secret.credentialId, settings, (value) =>
        use({ mode: 'value', value }),
      )
    : use(settings.secret)
}

export const personalModelPlugin = {
  inject: ['http', 'executions', 'workspaceModels', 'credentials', 'teamAccess', 'nodes'],
  apply(ctx: Context, options: { key: KeyObject }) {
    ctx.executions.personalInputs.register(
      ctx,
      options.key,
      'model',
      async (c, row, recipient, executionId) => {
        if (!row.model) throw new HttpError(404, 'execution_model_unconfigured')
        const owner = { userId: row.owner, workspace: { id: row.workspace } },
          accountId = row.model
        const settings =
          row.team && row.employee
            ? (await ctx.teamAccess.employeeAccounts(c, owner, row.team, row.employee, accountId))
                .model
            : await ctx.workspaceModels.resolve(c, owner, accountId)
        return withRuntimeModel(
          ctx.credentials,
          c,
          owner,
          row.team,
          settings,
          ctx.nodes.modelCapabilities(row.node).modelProviders,
          (model) =>
            sealScopedInput(recipient, personalModelInput, {
              executionId,
              conversationId: row.conversation,
              nodeId: row.node,
              accountId,
              expiresAt: new Date(Date.now() + 60000).toISOString(),
              model,
            }),
        )
      },
    )
  },
}
