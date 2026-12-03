import { Context } from '@deepseek-ai/cordis'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Projections from '@deepseek-ai/dsh-session-projection'
import Query from '@deepseek-ai/dsh-session-query-sqlite'
import * as Stats from '@deepseek-ai/dsh-session-stats'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { contextSnapshot } from './context-snapshot.ts'

// A short-lived reader keeps replay off the Node control loop and releases the log after each read.
async function metrics(home: string, id: string) {
  const ctx = new Context()
  try {
    await ctx.plugin(Persistence, { root: join(home, 'sessions') })
    await ctx.plugin(Sessions)
    await ctx.plugin(Projections)
    await ctx.plugin(Stats)
    await ctx.plugin(TokenMeter)
    await ctx.plugin(Query, { path: ':memory:', openAt: 'never' })
    using observation = await ctx.sessionQuery.observeSession(SessionId(id))
    return await contextSnapshot(observation, id, await realpath(process.cwd()), 'metrics')
  } finally {
    await ctx.fiber.dispose()
  }
}

process.stdout.write(JSON.stringify(await metrics(process.argv[2]!, process.argv[3]!)))
