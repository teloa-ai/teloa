import { z } from 'zod'

export const groupReactionEmojis = [
  '👍',
  '👎',
  '✅',
  '❌',
  '👀',
  '🎉',
  '❤️',
  '🙏',
  '🤔',
  '🚀',
  '⚠️',
  '📌',
] as const
export type GroupReactionEmoji = (typeof groupReactionEmojis)[number]

export const groupReactionChange = z.strictObject({
  requestId: z.uuid(),
  emoji: z.enum(groupReactionEmojis),
  active: z.boolean(),
})
export type GroupReactionChange = z.infer<typeof groupReactionChange>

export interface GroupReactionSummary {
  emoji: GroupReactionEmoji
  count: number
  mine: boolean
  actors: Array<{ kind: 'owner' | 'employee'; name: string | null }>
}

export interface GroupQuotedMessage {
  id: string
  author: { kind: 'owner' | 'employee'; name: string | null }
  excerpt: string
}
