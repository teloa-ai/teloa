import { createRequire } from 'node:module'
import type { Context } from 'cordis'
import type { DeploymentRelease } from '@teloa/protocol'

const manifest: { version: string } = createRequire(import.meta.url)('../../../package.json')
export const deploymentRelease: DeploymentRelease = {
  edition: 'community',
  version: manifest.version,
}
export const deploymentPlugin = {
  inject: ['http', 'identity'],
  apply(ctx: Context) {
    ctx.http.route(ctx, 'GET', '/api/deployment/release', async ({ request }) => {
      await ctx.identity.require(request)
      return deploymentRelease
    })
  },
}
