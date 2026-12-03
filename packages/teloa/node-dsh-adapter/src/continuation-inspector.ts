import { realpath } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-cmdline'
import type {} from '@deepseek-ai/dsh-session-query'
import { contextSnapshot } from './context-snapshot.ts'
import { readShellHistory } from './shell-history.ts'
import type {
  NativeInputCheckpoint,
  NativeShellSource,
  ContextView,
  ContextPluginRead,
} from '@teloa/protocol/node'
import { inspectHistory } from './continuation-history.ts'

export const name = 'teloa-continuation-inspector'
export const inject = ['loader', 'sessionQuery']

export function apply(
  ctx: Context,
  config:
    | { anchor: NativeInputCheckpoint }
    | { source: NativeShellSource; offset: number }
    | { context: { sessionId: string; view: ContextView; query?: ContextPluginRead } },
) {
  const exit = ctx.get('appExit')
  if (!exit) throw Error('inspection_launcher_unavailable')
  const inspect = async () => {
    await ctx.loader.await()
    using observation = await ctx.sessionQuery.observeSession(
      SessionId(
        ('context' in config ? config.context : 'anchor' in config ? config.anchor : config.source)
          .sessionId,
      ),
      {
        projectionMode:
          'context' in config && !['export', 'plugin'].includes(config.context.view)
            ? 'all'
            : 'none',
      },
    )
    const cwd = await realpath(process.cwd())
    if ('context' in config)
      return contextSnapshot(
        observation,
        config.context.sessionId,
        cwd,
        config.context.view,
        ctx.get('teloaContextPluginReader'),
        config.context.query,
      )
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
