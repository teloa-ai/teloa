import type { NativeShellSource } from '@teloa/protocol/node'
import { shellResultText, shellTextDigest } from './shell-history.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-tool-executor-ptc'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import {
  capabilityToolName,
  privateToolDetailName,
  projectReceiptToolNames,
  type ToolActivity,
} from '@teloa/protocol'

type ShellLocation = Omit<NativeShellSource, 'sessionId'>

// Categories displayed by the fixed DSH chat process header. Engine names are interpreted here.
function category(name: string): ToolActivity['category'] {
  if (name === 'read') return 'read'
  if (name === 'read_image') return 'readImage'
  if (name === 'grep' || name === 'glob' || name.endsWith('_inspect')) return 'search'
  if (name === 'write') return 'write'
  if (name === 'edit' || name === 'apply_patch') return 'edit'
  if (
    ['bash', 'pwsh', 'exec_command', 'write_stdin'].includes(name) ||
    name.startsWith('terminal_')
  )
    return 'commands'
  if (name === 'run_code') return 'code'
  if (name === 'web_search') return 'webSearch'
  if (name === 'web_fetch') return 'webFetch'
  if (name === 'subagent' || name.startsWith('subagent_') || name === 'spawn_teammate')
    return 'subagents'
  if (['todo_write', 'create_goal', 'update_goal', 'get_goal'].includes(name)) return 'plan'
  if (name === 'ask_user_question' || name === 'request_user_input') return 'questions'
  return 'tools'
}

export type ToolObservation = Pick<
  ToolActivity,
  'capabilities' | 'savedMaterial' | 'projectReceipt'
>
const observableProjectTools = new Set<string>(Object.values(projectReceiptToolNames))

interface Observed {
  call: ToolActivity
  seq: SessionEvent['seq']
  turn: number
  step: number
  root: string
  inputDigest?: string
  originalName: string
}

function outcome(
  matched: boolean,
  isError: boolean | undefined,
  error: unknown,
): ToolActivity['state'] {
  if (!matched) return 'unconfirmed'
  if (error !== undefined || isError === true) return 'failed'
  return isError === false ? 'succeeded' : 'unconfirmed'
}

/** Project live events of one engine turn without copying user arguments, filenames, output or diagnostics. */
export function projectToolActivity(
  publish: (call: ToolActivity, shell?: ShellLocation) => void,
  takeObservation?: (call: string) => ToolObservation | undefined,
) {
  const calls = new Map<string, Observed>()
  let position = 0
  let group = 0
  function start(
    key: string,
    name: string,
    seq: SessionEvent['seq'],
    turn: number,
    step: number,
    root: string,
    parent?: Observed,
  ) {
    const id = ++position
    if (!group) group = id
    const call: ToolActivity = {
      id,
      group: parent?.call.group ?? group,
      ...(parent && { parent: parent.call.id }),
      name: /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,95}$/.test(name) ? name : 'tool',
      category: category(name),
      state: 'started',
    }
    calls.set(key, { call, seq, turn, step, root, originalName: name })
    publish(call)
  }
  function settle(
    entry: Observed,
    state: ToolActivity['state'],
    result?: Extract<SessionEvent, { type: 'tool/result' }>,
  ) {
    if (entry.call.state === state) return
    // A contradictory second receipt cannot establish that the action succeeded.
    const next = entry.call.state === 'started' ? state : 'unconfirmed'
    if (entry.call.state === next) return
    const call = { ...entry.call, state: next }
    const observation =
      call.parent === undefined &&
      (call.name === capabilityToolName ||
        call.name === 'teloa_material_revise' ||
        observableProjectTools.has(call.name))
        ? takeObservation?.(entry.root)
        : undefined
    delete call.capabilities
    delete call.savedMaterial
    delete call.projectReceipt
    if (next === 'succeeded' && observation) {
      if (call.name === capabilityToolName && observation.capabilities)
        call.capabilities = observation.capabilities
      if (call.name === 'teloa_material_revise' && observation.savedMaterial)
        call.savedMaterial = observation.savedMaterial
      if (
        observation.projectReceipt &&
        call.name === projectReceiptToolNames[observation.projectReceipt.kind]
      )
        call.projectReceipt = observation.projectReceipt
    }
    entry.call = call
    const name = privateToolDetailName.safeParse(call.name)
    if (
      result &&
      entry.inputDigest &&
      name.success &&
      (next === 'succeeded' || next === 'failed')
    ) {
      const text = shellResultText(result)
      if (text !== null)
        return publish(call, {
          name: name.data,
          callSeq: entry.seq,
          resultSeq: result.seq,
          inputDigest: entry.inputDigest,
          outputDigest: shellTextDigest(text),
        })
    }
    publish(call)
  }
  return (event: SessionEvent) => {
    if (
      event.type === 'user/message' ||
      (event.type === 'assistant/message' &&
        event.data.message.content.some((block) => block.type === 'text' && block.text.trim()))
    ) {
      group = 0
    } else if (event.type === 'tool/call') {
      const { callId, name, turn, step } = event.data
      const prior = calls.get(callId)
      if (prior && prior.turn === turn && prior.step === step) {
        if (prior.seq !== event.seq || prior.originalName !== name) settle(prior, 'unconfirmed')
        return
      }
      start(callId, name, event.seq, turn, step, callId)
      if (privateToolDetailName.safeParse(name).success && typeof event.data.arguments === 'string')
        calls.get(callId)!.inputDigest = shellTextDigest(event.data.arguments)
    } else if (event.type === 'tool/result') {
      const { message, turn, step, error } = event.data
      const entry = calls.get(message.toolCallId)
      if (!entry || entry.call.parent !== undefined || entry.turn !== turn || entry.step !== step)
        return
      const matched =
        message.source.kind === 'tool' &&
        message.source.callId === message.toolCallId &&
        (!event.sourceEventSeqs?.length || event.sourceEventSeqs.includes(entry.seq))
      settle(entry, outcome(matched, message.isError, error), event)
    } else if (event.type === 'tool/ptc-dispatch-start') {
      const { subCallId, name, parentCallId, rootCallId } = event.data
      const parent = calls.get(parentCallId)
      const root = calls.get(rootCallId)
      if (!root) return
      if (!parent || parent.root !== rootCallId || calls.has(subCallId)) {
        if (calls.get(subCallId)?.seq !== event.seq) settle(root, 'unconfirmed')
        return
      }
      start(subCallId, name, event.seq, parent.turn, parent.step, rootCallId, parent)
    } else if (event.type === 'tool/ptc-dispatch') {
      const { subCallId, parentCallId, rootCallId, name, isError, error } = event.data
      const entry = calls.get(subCallId)
      if (!entry || entry.call.parent === undefined) {
        const root = calls.get(rootCallId)
        if (root) settle(root, 'unconfirmed')
        return
      }
      const matched =
        entry.originalName === name &&
        entry.root === rootCallId &&
        entry.call.parent === calls.get(parentCallId)?.call.id
      settle(entry, outcome(matched, isError, error))
    }
  }
}

export function observeToolActivity(
  ctx: Context,
  emit: (session: string, call: ToolActivity, shell?: NativeShellSource) => void,
  takeObservation?: (session: string, call: string) => ToolObservation | undefined,
) {
  let root: Agent | undefined
  ctx.on('agent/created', ({ agent }) => {
    if (!root && !agent.session.header.parentSession) root = agent
    return undefined
  })
  const project = projectToolActivity(
    (call, shell) => {
      if (root) emit(String(root.id), call, shell && { sessionId: String(root.id), ...shell })
    },
    (call) => root && takeObservation?.(String(root.id), call),
  )
  ctx.on('session/event', (session, event) => {
    if (root && root.session === session) project(event)
  })
}
