import { conversationMentionLabels, type VisibleMessage } from '@teloa/protocol'

export interface TurnRailItem {
  turn: number
  prompt: string
  response: string
  anchor: { kind: 'loaded'; key: string }
}
export type RailTranslate = (
  key:
    | 'chat.turnNavigation.jump'
    | 'chat.turnNavigation.jumpLoad'
    | 'chat.turnNavigation.label'
    | 'chat.turnNavigation.turn',
  values?: { turn: number },
) => string

function preview(value: string, limit: number) {
  const text = value
    .slice(0, limit * 2)
    .replace(/\s+/gu, ' ')
    .trim()
  return value.length > limit * 2 || text.length > limit
    ? text.slice(0, limit - 1).trimEnd() + '…'
    : text
}
export function visibleTurns(messages: readonly VisibleMessage[]) {
  const turns: TurnRailItem[] = [],
    byExecution = new Map<string, TurnRailItem>()
  for (const message of messages) {
    if (message.role === 'user') {
      const item: TurnRailItem = {
        turn: turns.length + 1,
        prompt: preview(
          message.body || message.attachments?.map((file) => file.name).join(', ') || '',
          50,
        ),
        response: '',
        anchor: { kind: 'loaded', key: message.id },
      }
      turns.push(item)
      if (message.executionId) byExecution.set(message.executionId, item)
    } else {
      const item = message.executionId ? byExecution.get(message.executionId) : turns.at(-1)
      if (item && message.body.trim())
        item.response = preview(conversationMentionLabels(message.body), 120)
    }
  }
  return turns
}
