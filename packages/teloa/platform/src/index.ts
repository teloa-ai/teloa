import { Context } from 'cordis'
import { httpPlugin } from './domains/http/index.ts'
import { identityPlugin } from './domains/identity/index.ts'
import { storagePlugin } from './domains/storage/index.ts'
import { conversationsPlugin } from './domains/conversations/index.ts'

export async function createPlatform(options: {
  connectionString: string
  secureCookies?: boolean
}) {
  const ctx = new Context()
  ctx.plugin(httpPlugin)
  ctx.plugin(storagePlugin, { connectionString: options.connectionString })
  ctx.plugin(identityPlugin, { secureCookies: options.secureCookies ?? false })
  ctx.plugin(conversationsPlugin)
  try {
    await ctx.start()
    await ctx.database.initialize()
    return ctx
  } catch (error) {
    await ctx.stop()
    throw error
  }
}
