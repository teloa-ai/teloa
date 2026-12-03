import type { ConversationActivity } from '@teloa/protocol'
import {
  ConversationNodeAssembler,
  inspectSystemPrompt,
  inspectRequestPrompt,
  type Registry,
  type TrajectorySnapshot,
  registerTrajectoryMessageDefinitions,
  registerTrajectoryAssistantDefinition,
  registerTrajectoryCompactionDefinitions,
  registerTrajectoryToolDefinition,
  registerTrajectoryRequestHeaderDefinition,
  registerTrajectoryConversationView,
} from '../../../../vendor/session-projection.js'

export function viewRegistry() {
  const events: unknown[] = [],
    views: unknown[] = []
  const host: Registry = {
    uiConversation: {
      inspectRequestPrompt,
      inspectSystemPrompt,
      events: { register: (definition) => events.push(definition) },
      views: { register: (definition) => views.push(definition) },
    },
  }
  function assemble(
    records: ConversationActivity['records'],
    target: 'trajectory',
  ): TrajectorySnapshot
  function assemble(records: ConversationActivity['records'], target: 'stats'): unknown
  function assemble(records: ConversationActivity['records'], target: 'stats' | 'trajectory') {
    const assembler = new ConversationNodeAssembler(
      { entries: () => events, fallbackEntry: () => undefined },
      { entries: () => views },
    )
    assembler.activateTarget(target)
    assembler.replaceWindow(
      records.map((event) => ({ type: 'event', event })),
      false,
    )
    assembler.flush()
    return assembler.snapshot(target)
  }
  return { host, assemble }
}
export function trajectorySnapshot(records: ConversationActivity['records']) {
  const registry = viewRegistry(),
    host = registry.host
  registerTrajectoryMessageDefinitions(host)
  registerTrajectoryRequestHeaderDefinition(host)
  registerTrajectoryAssistantDefinition(host)
  registerTrajectoryToolDefinition(host)
  registerTrajectoryCompactionDefinitions(host)
  registerTrajectoryConversationView(host)
  return registry.assemble(records, 'trajectory')
}
