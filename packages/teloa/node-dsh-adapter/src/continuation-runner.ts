import { realpath } from 'node:fs/promises'
import { text as readText } from 'node:stream/consumers'
import type { Context } from '@deepseek-ai/cordis'
import { installModelSelection } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-cmdline'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionObservation } from '@deepseek-ai/dsh-session-query'
import type { CheckedContinuation } from '@teloa/protocol/node'
import { inspectHistory } from './continuation-history.ts'
import { submitNativePrompt } from './native-prompt.ts'

export const name = 'teloa-continuation-runner'
export const inject = [
  'loader',
  'agents',
  'agentDefaultModel',
  'sessionPersistence',
  'sessionQuery',
  'sessions',
]
class ChangedHistory extends Error {}

async function run(ctx: Context, checked: CheckedContinuation) {
  await ctx.loader.await()
  const prompt = await readText(process.stdin)
  if (!prompt.trim()) throw new ChangedHistory()
  const workspace = await realpath(process.cwd())
  const id = SessionId(checked.anchor.sessionId)
  const verify = (view: Pick<SessionObservation, 'header' | 'inheritedEventCount' | 'events'>) => {
    if (inspectHistory(view, checked.anchor, workspace) !== checked.prefixSha256)
      throw new ChangedHistory()
  }
  let originalLength: number
  {
    using original = await ctx.sessionQuery.observeSession(id, { projectionMode: 'none' })
    verify(original)
    originalLength = original.events.length
  }
  const selection = ctx.agentDefaultModel.currentSelection()
  const { agent } = await ctx.agents.resume({
    resumeSessionId: id,
    agentOptions: { provider: selection.provider, model: selection.model },
    setup(agentCtx, original) {
      installModelSelection(agentCtx, { current: selection, assembled: undefined })
      // Recheck the exact native prefix under its write lease before publishing a runnable agent.
      return {
        commit() {
          const session = original.session
          let events = session.snapshotEvents()
          // The pinned engine appends one empty marker when it opens an existing log for writing.
          // Compare every event the owner inspected, and reject any intervening input or action.
          const added = events[originalLength]
          if (
            events.length === originalLength + 1 &&
            added?.seq === originalLength &&
            added.type === 'session/end-seed' &&
            Object.keys(added.data).length === 0 &&
            Object.keys(added).every((key) => ['type', 'seq', 'time', 'data'].includes(key))
          )
            events = events.slice(0, originalLength)
          verify({
            header: session.header,
            inheritedEventCount: session.inheritedEventCount,
            events,
          })
        },
      }
    },
  })
  await submitNativePrompt(ctx, agent, prompt, true)
}

export function apply(ctx: Context, checked: CheckedContinuation) {
  const exit = ctx.get('appExit')
  if (!exit) throw Error('continuation_launcher_unavailable')
  void run(ctx, checked).then(
    () => exit(0),
    (error: unknown) => {
      const message =
        error instanceof ChangedHistory ? 'continuation_source_changed' : 'native_turn_unavailable'
      process.stdout.write(JSON.stringify({ type: 'error', message }) + '\n', () => exit(1))
    },
  )
}
