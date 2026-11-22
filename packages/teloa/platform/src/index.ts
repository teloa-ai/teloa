import { Context } from 'cordis'
import { httpPlugin } from './domains/http/index.ts'
import { identityPlugin } from './domains/identity/index.ts'
import { storagePlugin } from './domains/storage/index.ts'
import { conversationsPlugin } from './domains/conversations/index.ts'
import { nodesPlugin } from './domains/nodes/index.ts'
import { executionsPlugin } from './domains/executions/index.ts'
import { approvalsPlugin } from './domains/approvals/index.ts'
import { filesPlugin } from './domains/files/index.ts'
import { workbenchEventsPlugin } from './domains/workbench-events/index.ts'
import type { KeyObject } from 'node:crypto'

export async function createPlatform(options: {
  connectionString: string
  secureCookies?: boolean
  nodeSigningKey?: KeyObject
  contentDirectory?: string
}) {
  const ctx = new Context()
  ctx.plugin(httpPlugin)
  ctx.plugin(storagePlugin, { connectionString: options.connectionString })
  ctx.plugin(identityPlugin, { secureCookies: options.secureCookies ?? false })
  ctx.plugin(conversationsPlugin)
  ctx.plugin(filesPlugin, options.contentDirectory ? { root: options.contentDirectory } : {})
  ctx.plugin(executionsPlugin)
  ctx.plugin(approvalsPlugin)
  ctx.plugin(workbenchEventsPlugin)
  if (options.nodeSigningKey) ctx.plugin(nodesPlugin, { key: options.nodeSigningKey })
  try {
    await ctx.start()
    await ctx.database.initialize()
    if (options.nodeSigningKey) await ctx.nodes.registry.initialize()
    return ctx
  } catch (error) {
    await ctx.stop()
    throw error
  }
}
