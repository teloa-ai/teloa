import { useMemo } from 'react'
import {
  savedMessageMaterial,
  type SavedMessageMaterial,
  type VisibleMessage,
} from '@teloa/protocol'
import {
  dialogueCardCursorAdvances,
  useConversationPages,
} from '../conversation/use-conversation-pages.ts'

export function useSavedMessageMaterials(
  conversation: string | undefined,
  messages: VisibleMessage[],
  session: string,
  revision: number,
) {
  const from = messages[0]?.cursor
  const through = messages.at(-1)?.cursor
  const path = from && through ? 'saved-materials?' + new URLSearchParams({ from, through }) : null
  const { pages, failed } = useConversationPages<{
    conversationId: string
    items: unknown[]
    next: string | null
  }>(conversation, path, session, revision, dialogueCardCursorAdvances, 'saved-materials')
  const byMessage = useMemo(() => {
    const grouped = new Map<string, SavedMessageMaterial[]>()
    for (const page of pages ?? []) {
      for (const item of page.items) {
        const card = savedMessageMaterial.safeParse(item)
        if (!card.success) return null
        const rows = grouped.get(card.data.messageId) ?? []
        rows.push(card.data)
        grouped.set(card.data.messageId, rows)
      }
    }
    return grouped
  }, [pages])
  return { byMessage, failed: failed || byMessage === null }
}
