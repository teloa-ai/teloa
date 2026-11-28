import { createHash } from 'node:crypto'
import type { SessionObservation } from '@deepseek-ai/dsh-session-query'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { shellDetailPageSize, type ShellDetailPage } from '@teloa/protocol'
import type { NativeShellSource } from '@teloa/protocol/node'

export const shellTextDigest = (text: string) => createHash('sha256').update(text).digest('hex')
export function shellResultText(event: Extract<SessionEvent, { type: 'tool/result' }>) {
  const blocks = event.data.message.content
  if (!blocks.every((b) => b.type === 'text')) return null
  return blocks.map((b) => b.text).join('\n')
}

function prefixPart(text: string, offset: number, limit: number) {
  const end = Math.min(text.length, offset + limit)
  const last = text.charCodeAt(end - 1)
  return text.slice(offset, end < text.length && last >= 0xd800 && last <= 0xdbff ? end - 1 : end)
}

/** Verify the recorded root call and sealed result again before exposing any portion of either. */
export function readShellHistory(
  snapshot: Pick<SessionObservation, 'header' | 'events'>,
  source: NativeShellSource,
  workspace: string,
  offset: number,
): ShellDetailPage | null {
  const { header, events } = snapshot
  if (header.id !== source.sessionId || header.cwd !== workspace || header.parentSession)
    return null
  const call = events[source.callSeq],
    result = events[source.resultSeq]
  if (
    call?.seq !== source.callSeq ||
    call.type !== 'tool/call' ||
    call.data.name !== source.name ||
    result?.seq !== source.resultSeq ||
    result.type !== 'tool/result'
  )
    return null
  const { message, step, turn } = result.data
  if (
    call.data.step !== step ||
    call.data.turn !== turn ||
    message.toolCallId !== call.data.callId ||
    message.source.kind !== 'tool' ||
    message.source.callId !== call.data.callId ||
    (result.sourceEventSeqs?.length && !result.sourceEventSeqs.includes(call.seq))
  )
    return null
  const input = call.data.arguments,
    output = shellResultText(result)
  if (
    typeof input !== 'string' ||
    output === null ||
    shellTextDigest(input) !== source.inputDigest ||
    shellTextDigest(output) !== source.outputDigest
  )
    return null
  const total = input.length + output.length
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > total) return null
  const section = offset < input.length ? input : output
  const start = offset < input.length ? offset : offset - input.length
  const previous = section.charCodeAt(start - 1),
    first = section.charCodeAt(start)
  if (previous >= 0xd800 && previous <= 0xdbff && first >= 0xdc00 && first <= 0xdfff) return null
  const inputPart = prefixPart(input, Math.min(input.length, offset), shellDetailPageSize)
  const outputPart =
    offset + inputPart.length < input.length
      ? ''
      : prefixPart(
          output,
          Math.max(0, offset - input.length),
          shellDetailPageSize - inputPart.length,
        )
  const end = offset + inputPart.length + outputPart.length
  return { input: inputPart, output: outputPart, next: end < total ? end : null }
}
