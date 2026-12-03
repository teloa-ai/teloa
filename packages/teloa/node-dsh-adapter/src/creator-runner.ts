import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { text as readText } from 'node:stream/consumers'
import type { Context } from '@deepseek-ai/cordis'
import { installModelSelection, type Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-cmdline'
import { submitNativeCommand, type CommandFile } from './native-command.ts'
import { submitNativePrompt } from './native-prompt.ts'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-session-query'

export const name = 'teloa-creator-runner'
export const inject = [
  'loader',
  'agents',
  'attachments',
  'commands',
  'goals',
  'agentDefaultModel',
  'sessionPersistence',
  'sessionProjections',
  'sessionQuery',
  'sessions',
]

function requireSession(header: SessionHeader, cwd: string, creator: boolean) {
  if (
    header.agentPreset !== (creator ? 'cordis' : undefined) ||
    header.cwd !== cwd ||
    header.origin ||
    header.parentSession ||
    header.isSeeded
  )
    throw Error('creator_session_mismatch')
}

interface RunnerConfig {
  resumeSessionId?: string
  command?: boolean
  standard?: boolean
  files?: CommandFile[]
}
async function run(ctx: Context, { resumeSessionId, command, standard, files }: RunnerConfig) {
  await ctx.loader.await()
  const prompt = await readText(process.stdin)
  if (!prompt.trim()) throw Error('empty_creator_turn')
  const cwd = await realpath(process.cwd())
  const sessionId = brandString<SessionId>(resumeSessionId ?? 'session-' + randomUUID())
  const presets = standard ? undefined : ctx.get('agentPresets')
  if (!standard && !presets) throw Error('creator_launcher_unavailable')
  const preset = await presets?.resolve('cordis')
  const selection = ctx.agentDefaultModel.currentSelection()
  const agentOptions = { provider: selection.provider, model: selection.model }
  const setup = async (agentCtx: Context, agent: Agent) => {
    if (preset && presets) await presets.mount(agentCtx, preset.id)
    if (resumeSessionId) agent.model.select(selection)
    installModelSelection(agentCtx)
  }
  if (resumeSessionId) {
    using previous = await ctx.sessionQuery.observeSession(sessionId)
    requireSession(previous.header, cwd, !standard)
    if (standard && previous.events.some((event) => event.type === 'agent-preset/selected'))
      throw Error('command_session_mismatch')
  }
  const { agent } = resumeSessionId
    ? await ctx.agents.resume({ resumeSessionId: sessionId, agentOptions, setup })
    : await ctx.agents.create({
        sessionId,
        meta: { cwd, ...(preset && { agentPreset: preset.id }) },
        agentOptions,
        setup,
      })
  await agent.whenIdle()
  // Recheck the attached history after acquiring its write lease. A selection event can supersede the creation header.
  requireSession(agent.session.header, cwd, !standard)
  if (
    standard &&
    agent.session.snapshotEvents().some((event) => event.type === 'agent-preset/selected')
  )
    throw Error('command_session_mismatch')
  if (preset && ctx.sessionProjections.stateOf(agent.session, 'agentPreset') !== preset.id)
    throw Error('creator_session_mismatch')
  if (command) await submitNativeCommand(ctx, agent, prompt, files)
  else await submitNativePrompt(ctx, agent, prompt, false)
}

/** The CLI owns shutdown and the native session store. The Node owns the control connection. */
export function apply(ctx: Context, config: RunnerConfig) {
  const exit = ctx.get('appExit')
  if (!exit) throw Error('creator_launcher_unavailable')
  void run(ctx, config).then(
    () => exit(0),
    () => {
      process.stdout.write(
        JSON.stringify({ type: 'error', message: 'creator_turn_unavailable' }) + '\n',
      )
      exit(1)
    },
  )
}
