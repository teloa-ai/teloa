import { createReadStream } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type {} from '@deepseek-ai/dsh-attachment'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-goal'
import { nativeComposerCommand } from '@teloa/protocol'

export interface CommandFile {
  id: string
  title: string
  path: string
}

/** Dispatch an admitted human command on the same session lease used for ordinary turns. */
export async function submitNativeCommand(
  ctx: Context,
  agent: Agent,
  input: string,
  files: CommandFile[] = [],
) {
  const { line, referenceContext }: { line: string; referenceContext?: string } = input.startsWith(
    '{',
  )
    ? JSON.parse(input)
    : { line: input }
  const name = nativeComposerCommand(line)
  if (!name) throw Error('unsupported_composer_command')
  process.stdout.write(JSON.stringify({ type: 'session', sessionId: agent.id }) + '\n')
  let answer = ''
  const stop = ctx.on('session/event', (session, event) => {
    if (session === agent.session && event.type === 'assistant/message') {
      const text = event.data.message.content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('')
      if (text) answer = text
    }
  })
  const abort = new AbortController()
  const dispose = ctx.effect(() => () => abort.abort())
  try {
    const receipts = new Map<string, FileAttachmentRef>()
    for (const file of files) {
      const data = createReadStream(file.path, { signal: abort.signal })
      try {
        receipts.set(
          file.id,
          await ctx.attachments.saveFileStream({ name: file.title, data, signal: abort.signal }),
        )
      } finally {
        data.destroy()
      }
    }
    if (referenceContext)
      receipts.set(
        randomUUID(),
        await ctx.attachments.saveFile({
          name: 'conversation-references.txt',
          data: new TextEncoder().encode(referenceContext),
        }),
      )
    const unregister = receipts.size
      ? ctx.commands.registerFileReceiptResolver((source, id) =>
          source === agent ? receipts.get(id) : undefined,
        )
      : undefined
    const submitted = Array.from(receipts.keys(), (receiptId) => ({
      type: 'file' as const,
      receiptId,
    }))
    const execution = await ctx.commands
      .execute(agent, line.trim(), submitted, abort.signal)
      .finally(() => unregister?.())
    if (!execution) throw Error('unsupported_composer_command')
    // Goal rounds can be admitted after the command returns and the agent first becomes idle.
    const runningGoal = () => {
      const goal = ctx.goals.get(agent)
      return goal?.phase === 'active' && goal.activation === 'armed'
    }
    if (name === 'goal' && execution.result.kind === 'success' && runningGoal()) {
      await new Promise<void>((resolve) => {
        const remove = ctx.on('goal/changed', ({ agent: changed }) => {
          if (changed === agent && !runningGoal()) {
            remove()
            resolve()
          }
        })
        if (!runningGoal()) {
          remove()
          resolve()
        }
      })
    }
    await agent.whenIdle()
    await ctx.sessions.flush(agent.session)
    process.stdout.write(
      JSON.stringify({
        type: 'final',
        text: [execution.result.text, answer].filter(Boolean).join('\n\n'),
      }) + '\n',
    )
  } finally {
    stop()
    dispose()
  }
}
