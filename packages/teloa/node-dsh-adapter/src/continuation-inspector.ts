import { realpath } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-cmdline'
import type {} from '@deepseek-ai/dsh-session-query'
import { readShellHistory } from './shell-history.ts'
import type { NativeInputCheckpoint, NativeShellSource } from '@teloa/protocol/node'
import { inspectHistory } from './continuation-history.ts'

export const name = 'teloa-continuation-inspector'
export const inject = ['loader', 'sessionQuery']

export function apply(
  ctx: Context,
  config: { anchor: NativeInputCheckpoint } | { source: NativeShellSource; offset: number },
) {
  const exit = ctx.get('appExit')
  if (!exit) throw Error('inspection_launcher_unavailable')
  const inspect = async () => {
    await ctx.loader.await()
    using observation = await ctx.sessionQuery.observeSession(
      SessionId(('anchor' in config ? config.anchor : config.source).sessionId),
      {
        projectionMode: 'none',
      },
    )
    const cwd = await realpath(process.cwd())
    return 'anchor' in config
      ? { continuation: inspectHistory(observation, config.anchor, cwd) }
      : { page: readShellHistory(observation, config.source, cwd, config.offset) }
  }
  void inspect().then(
    (result) => {
      process.stdout.write(JSON.stringify(result) + '\n', () => exit(0))
    },
    () => exit(1),
  )
}
