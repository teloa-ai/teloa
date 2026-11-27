import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { SessionObservation } from '@deepseek-ai/dsh-session-query'
import { canonicalJson, type NativeInputCheckpoint } from '@teloa/protocol/node'

function prefix(events: readonly SessionEvent[], through: number) {
  const hash = createHash('sha256')
  for (let index = 0; index <= through; index++) {
    const event = events[index]
    if (!event || event.seq !== index) return null
    // Compare the persisted JSON representation, including between live and cold observations.
    hash.update(canonicalJson(JSON.parse(JSON.stringify(event)))).update('\n')
  }
  return hash.digest('hex')
}

export function observeOriginalInput(
  ctx: Context,
  publish: (anchor: NativeInputCheckpoint) => void,
) {
  ctx.on('session/event', (session, event) => {
    const header = session.header
    if (
      header.origin ||
      header.parentSession ||
      header.isSeeded ||
      header.agentPreset ||
      event.type !== 'user/message' ||
      event.surfaceOp !== 'append' ||
      event.data.source.kind !== 'user'
    )
      return
    const digest = prefix(session.snapshotEvents(), event.seq)
    if (digest)
      publish({ sessionId: String(header.id), messageSeq: event.seq, prefixSha256: digest })
  })
}

/** Only a drained native inbox and an unambiguous turn can offer a manual continuation. */
export function inspectHistory(
  snapshot: Pick<SessionObservation, 'header' | 'inheritedEventCount' | 'events'>,
  anchor: NativeInputCheckpoint,
  workspace: string,
) {
  const { header, events } = snapshot
  if (
    header.id !== anchor.sessionId ||
    header.cwd !== workspace ||
    header.origin ||
    header.parentSession ||
    header.isSeeded ||
    header.agentPreset ||
    snapshot.inheritedEventCount ||
    anchor.messageSeq < 0 ||
    anchor.messageSeq >= events.length
  )
    return null
  const input = events[anchor.messageSeq]
  if (
    input?.type !== 'user/message' ||
    input.data.source.kind !== 'user' ||
    input.surfaceOp !== 'append' ||
    prefix(events, anchor.messageSeq) !== anchor.prefixSha256
  )
    return null
  let start = anchor.messageSeq - 1
  while (start >= 0 && events[start]?.type !== 'turn/start') start--
  if (start < 0) return null
  const queues = { 'next-turn': [] as string[], 'next-step': [] as string[] }
  let admitted = 0,
    claimed = 0
  for (const event of events) {
    if (event.type === 'agent-preset/selected') return null
    if (event.type !== 'agent/inbox/spliced') continue
    const { target, start: offset, removedCount = 0, inserted, outcome } = event.data
    const queue = queues[target]
    if (
      !queue ||
      offset < 0 ||
      offset > queue.length ||
      removedCount < 0 ||
      offset + removedCount > queue.length
    )
      return null
    const removed = queue.splice(offset, removedCount, ...inserted.map((message) => message.id))
    const original = inserted.filter((message) => message.id === input.data.id)
    if (original.length) {
      if (event.seq >= anchor.messageSeq || target !== 'next-turn') return null
      if (original.length !== 1 || canonicalJson(original[0]) !== canonicalJson(input.data))
        return null
      admitted++
    }
    if (removed.includes(input.data.id)) {
      if (
        outcome === 'canceled' ||
        event.seq <= start ||
        event.seq >= anchor.messageSeq ||
        removed.length !== 1
      )
        return null
      claimed++
    }
  }
  if (admitted !== 1 || claimed !== 1 || queues['next-turn'].length || queues['next-step'].length)
    return null
  const calls = new Map<string, { seq: number; turn: number; step: number }>()
  const seen = new Set<string>()
  let ended = false
  for (const event of events.slice(start)) {
    if (ended && event.type !== 'session/end-seed') return null
    if (
      (event.type === 'user/message' &&
        event.seq !== anchor.messageSeq &&
        String(event.data.source.kind) !== 'runtime-context') ||
      (event.type === 'turn/start' && event.seq !== start) ||
      event.type.startsWith('team/') ||
      (event.type.startsWith('subagent/') && event.type !== 'subagent/catalog') ||
      event.type.startsWith('approval/') ||
      event.type.startsWith('tool/ptc-')
    )
      return null
    if (event.type === 'tool/call') {
      const { callId, name, turn, step } = event.data
      if (!['read', 'read_image', 'glob', 'grep'].includes(name) || seen.has(callId)) return null
      seen.add(callId)
      calls.set(callId, { seq: event.seq, turn, step })
    }
    if (event.type === 'tool/result') {
      const { message, turn, step, error } = event.data
      const call = calls.get(message.toolCallId)
      if (
        !call ||
        error ||
        message.isError ||
        call.turn !== turn ||
        call.step !== step ||
        message.source.kind !== 'tool' ||
        message.source.callId !== message.toolCallId ||
        event.sourceEventSeqs?.length !== 1 ||
        event.sourceEventSeqs[0] !== call.seq
      )
        return null
      calls.delete(message.toolCallId)
    }
    if (event.type === 'turn/end') {
      const reason = event.data.reason
      if (
        reason.kind !== 'error' &&
        reason.kind !== 'interrupted' &&
        !(reason.kind === 'aborted' && reason.reason.kind === 'disposed')
      )
        return null
      ended = true
    }
  }
  return ended && !calls.size ? prefix(events, events.length - 1) : null
}
