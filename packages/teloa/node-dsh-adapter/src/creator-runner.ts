import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { text as readText } from 'node:stream/consumers'
import type { Context } from '@deepseek-ai/cordis'
import { installModelSelection } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-cmdline'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-session-query'

export const name = 'teloa-creator-runner'
export const inject = [
  'loader',
  'agents',
  'agentDefaultModel',
  'agentPresets',
  'sessionPersistence',
  'sessionProjections',
  'sessionQuery',
  'sessions',
]

function requireCreatorSession(header: SessionHeader, cwd: string) {
  if (
    header.agentPreset !== 'cordis' ||
    header.cwd !== cwd ||
    header.origin ||
    header.parentSession ||
    header.isSeeded
  )
    throw Error('creator_session_mismatch')
}

async function run(ctx: Context, resumeSessionId?: string) {
  await ctx.loader.await()
  const prompt = await readText(process.stdin)
  if (!prompt.trim()) throw Error('empty_creator_turn')
  const cwd = await realpath(process.cwd())
  const sessionId = brandString<SessionId>(resumeSessionId ?? 'session-' + randomUUID())
  const preset = await ctx.agentPresets.resolve('cordis')
  const selection = ctx.agentDefaultModel.currentSelection()
  const agentOptions = { provider: selection.provider, model: selection.model }
  const setup = async (agentCtx: Context) => {
    await ctx.agentPresets.mount(agentCtx, preset.id)
    installModelSelection(agentCtx, { current: selection, assembled: undefined })
  }
  if (resumeSessionId) {
    using previous = await ctx.sessionQuery.observeSession(sessionId)
    requireCreatorSession(previous.header, cwd)
  }
  const { agent } = resumeSessionId
    ? await ctx.agents.resume({ resumeSessionId: sessionId, agentOptions, setup })
    : await ctx.agents.create({
        sessionId,
        meta: { cwd, agentPreset: preset.id },
        agentOptions,
        setup,
      })
  await agent.whenIdle()
  // Recheck the attached history after acquiring its write lease. A selection event can supersede the creation header.
  requireCreatorSession(agent.session.header, cwd)
  if (ctx.sessionProjections.stateOf(agent.session, 'agentPreset') !== preset.id)
    throw Error('creator_session_mismatch')
  process.stdout.write(JSON.stringify({ type: 'session', sessionId }) + '\n')
  let answer = ''
  let completed = false
  const stopFailure = ctx.on('agent/error', ({ agent: source }) => {
    if (source === agent) completed = false
  })
  const stopEvents = ctx.on('session/event', (session, event) => {
    if (session !== agent.session) return
    if (event.type === 'assistant/message') {
      const message = event.data.message.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('')
      if (message) answer = message
    } else if (event.type === 'turn/end') completed = event.data.reason.kind === 'completed'
  })
  try {
    agent.followup(
      createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }),
    )
    await agent.whenIdle()
    await ctx.sessions.flush(agent.session)
    if (!completed) throw Error('creator_turn_incomplete')
    process.stdout.write(JSON.stringify({ type: 'final', text: answer }) + '\n')
  } finally {
    stopEvents()
    stopFailure()
  }
}

/** The CLI owns shutdown and the native session store. The Node owns the control connection. */
export function apply(ctx: Context, config: { resumeSessionId?: string }) {
  const exit = ctx.get('appExit')
  if (!exit) throw Error('creator_launcher_unavailable')
  void run(ctx, config.resumeSessionId).then(
    () => exit(0),
    () => {
      process.stdout.write(
        JSON.stringify({ type: 'error', message: 'creator_turn_unavailable' }) + '\n',
      )
      exit(1)
    },
  )
}
