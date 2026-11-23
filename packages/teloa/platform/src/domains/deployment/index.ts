import { createRequire } from 'node:module'
import type { Context } from 'cordis'
import type { DeploymentRelease } from '@teloa/protocol'

export const deploymentPlugin = {
  inject: ['http', 'identity'],
  apply(ctx: Context) {
    const manifest: { version: string } = createRequire(import.meta.url)('../../../package.json')
    const release: DeploymentRelease = { edition: 'community', version: manifest.version }
    ctx.http.route(ctx, 'GET', '/api/deployment/release', async ({ request }) => {
      await ctx.identity.require(request)
      return release
    })
  },
}
