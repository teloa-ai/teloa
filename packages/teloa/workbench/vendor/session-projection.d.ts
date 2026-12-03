// Public boundary of the pinned, browser-only DSH event assembler.
import type { ConversationActivity } from '@teloa/protocol'
import type { TrajectoryTranslate } from '../src/client/conversation/trajectory/locales.ts'
import type { TrajectoryTurnModel } from '../src/client/conversation/trajectory/inspection-data.ts'
type Registration = { register(definition: unknown): void }
export function inspectSystemPrompt(previous: unknown, event: EventRecord): unknown
export function inspectRequestPrompt(
  previous: unknown,
  event: EventRecord,
  system: unknown,
): unknown
export type Registry = {
  uiConversation: {
    events: Registration
    views: Registration
    inspectSystemPrompt: typeof inspectSystemPrompt
    inspectRequestPrompt: typeof inspectRequestPrompt
  }
}
export type EventRecord = ConversationActivity['records'][number]
export interface TrajectorySnapshot {
  eventNodes: unknown[]
  requests: { purpose: string; startSeq: number }[]
  partial: unknown
}
export class ConversationNodeAssembler {
  constructor(
    events: { entries(): readonly unknown[]; fallbackEntry(): undefined },
    views: { entries(): readonly unknown[] },
  )
  activateTarget(target: string): boolean
  replaceWindow(entries: { type: 'event'; event: EventRecord }[], more: boolean): unknown
  flush(): unknown
  snapshot(target: 'trajectory'): TrajectorySnapshot
  snapshot(target: string): unknown
}
export function numberTrajectoryRequests(
  snapshot: TrajectorySnapshot,
  t: TrajectoryTranslate,
): import('../src/client/conversation/trajectory/TrajectoryTable.tsx').TrajectoryRequestNumber[]
export function deriveTrajectoryLayout(
  input: TrajectorySnapshot & { nodes: unknown[] },
  t: TrajectoryTranslate,
): TrajectoryTurnModel[]
export function registerTrajectoryMessageDefinitions(ctx: Registry): void
export function registerTrajectoryRequestHeaderDefinition(ctx: Registry): void
export function registerTrajectoryAssistantDefinition(ctx: Registry): void
export function registerTrajectoryToolDefinition(ctx: Registry): void
export function registerTrajectoryCompactionDefinitions(ctx: Registry): void
export function registerTrajectoryConversationView(ctx: Registry): void
