import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-subagent'

export async function submitNativePrompt(
  ctx: Context,
  agent: Agent,
  prompt: string,
  waitForChildren: boolean,
) {
  process.stdout.write(JSON.stringify({ type: 'session', sessionId: String(agent.id) }) + '\n')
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
    const children = waitForChildren ? ctx.get('subagents') : undefined
    for (;;) {
      await agent.whenIdle()
      const at = agent.session.seq
      if (
        !children ||
        (!(await children.waitForChildren(agent)) &&
          agent.status === 'idle' &&
          agent.session.seq === at)
      )
        break
    }
    await ctx.sessions.flush(agent.session)
    if (!completed) throw Error('native_turn_incomplete')
    process.stdout.write(JSON.stringify({ type: 'final', text: answer }) + '\n')
  } finally {
    stopEvents()
    stopFailure()
  }
}
