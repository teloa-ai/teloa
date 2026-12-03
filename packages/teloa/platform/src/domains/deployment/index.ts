import { z } from 'zod'
import { createRequire } from 'node:module'
import { ScopeStatus, type Context } from 'cordis'
import type {
  DeploymentComponents,
  DeploymentRelease,
  ModuleState,
  PlatformModule,
} from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { ownedComponentTargets, ownedPluginReport } from '../nodes/index.ts'

const manifest: { version: string } = createRequire(import.meta.url)('../../../package.json')
const framework: { name: string; version: string } = createRequire(import.meta.url)(
  'cordis/package.json',
)
const states: Record<ScopeStatus, ModuleState> = {
  [ScopeStatus.PENDING]: 'pending',
  [ScopeStatus.LOADING]: 'loading',
  [ScopeStatus.ACTIVE]: 'active',
  [ScopeStatus.FAILED]: 'failed',
  [ScopeStatus.DISPOSED]: 'disposed',
}
export function describePlatformModules(
  ctx: Context,
  modules: ReadonlyMap<string, object>,
): PlatformModule[] {
  const loaded = new Map<object, ModuleState>()
  for (const scope of ctx.registry.values()) loaded.set(scope.plugin, states[scope.status])
  return Array.from(modules, ([name, plugin]) => ({
    name,
    state: loaded.get(plugin) ?? 'unregistered',
  }))
}
export const deploymentRelease = {
  edition: 'community',
  version: manifest.version,
} as const
export const deploymentPlugin = {
  inject: {
    http: { required: true },
    identity: { required: true },
    database: { required: true },
    nodes: { required: false },
  },
  apply(ctx: Context, options: { modules: () => PlatformModule[]; manualFeedback: boolean }) {
    ctx.http.route(
      ctx,
      'GET',
      '/api/deployment/release',
      async ({ request }): Promise<DeploymentRelease> => {
        await ctx.identity.require(request)
        return { ...deploymentRelease, manualFeedback: options.manualFeedback }
      },
    )
    ctx.http.route(
      ctx,
      'GET',
      '/api/deployment/components/:node/plugins',
      async ({ request, url, params }) => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
        const parsed = z.uuid().safeParse(params.node)
        if (!parsed.success) throw new HttpError(404, 'environment_unavailable')
        const load = () => ownedPluginReport(ctx.database, owner, parsed.data)
        let saved = await load()
        if (!saved) throw new HttpError(404, 'environment_unavailable')
        let fresh = false
        const gateway = ctx.nodes
        if (!saved.revoked && gateway?.online(parsed.data)) {
          try {
            fresh = await gateway.refreshPluginInventory(parsed.data)
          } catch (error) {
            if (!(error instanceof HttpError)) throw error
          }
          saved = await load()
          if (!saved) throw new HttpError(404, 'environment_unavailable')
        }
        return {
          observation: saved.observation && {
            ...saved.observation,
            current: !!(
              fresh &&
              !saved.revoked &&
              saved.report &&
              gateway?.currentComponentReport(parsed.data, saved.report)
            ),
          },
        }
      },
    )
    ctx.http.route(
      ctx,
      'GET',
      '/api/deployment/components',
      async ({ request, url }): Promise<DeploymentComponents> => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
        const gateway = ctx.nodes
        return {
          platform: {
            version: deploymentRelease.version,
            framework: { name: framework.name, version: framework.version },
            modules: options.modules(),
          },
          targets: await ownedComponentTargets(
            ctx.database,
            owner,
            (node) => gateway?.online(node) ?? false,
            (node, observation) => gateway?.currentComponentReport(node, observation) ?? false,
          ),
        }
      },
    )
  },
}
