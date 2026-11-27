import { realpath } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-cmdline'
import type {} from '@deepseek-ai/dsh-session-query'
import type { NativeInputCheckpoint } from '@teloa/protocol/node'
import { inspectHistory } from './continuation-history.ts'

export const name = 'teloa-continuation-inspector'
export const inject = ['loader', 'sessionQuery']

export function apply(ctx: Context, config: { anchor: NativeInputCheckpoint }) {
  const exit = ctx.get('appExit')
  if (!exit) throw Error('inspection_launcher_unavailable')
  const inspect = async () => {
    await ctx.loader.await()
    using observation = await ctx.sessionQuery.observeSession(SessionId(config.anchor.sessionId), {
      projectionMode: 'none',
    })
    return inspectHistory(observation, config.anchor, await realpath(process.cwd()))
  }
  void inspect().then(
    (digest) => {
      process.stdout.write(JSON.stringify({ continuation: digest }) + '\n', () => exit(0))
    },
    () => exit(1),
  )
}
