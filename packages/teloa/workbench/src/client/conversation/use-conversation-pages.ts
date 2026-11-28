import { useEffect, useMemo, useState } from 'react'
import { parseDialogueCardCursor } from '@teloa/protocol'
import { teamRequest } from '../teams-client.ts'

export function dialogueCardCursorAdvances(next: string, after: string | null) {
  return !!parseDialogueCardCursor(next) && (!after || next > after)
}

function numberAdvances(next: string, after: string | null) {
  return /^[1-9]\d{0,18}$/.test(next) && (!after || BigInt(next) > BigInt(after))
}
export function useConversationPages<
  T extends { conversationId: string; items: unknown[]; next: string | null },
>(
  conversationId: string | undefined,
  resource: string | null,
  session: string,
  revision: number,
  advances = numberAdvances,
  view: string | null = resource,
) {
  const path =
    conversationId && resource ? '/conversations/' + conversationId + '/' + resource : null
  const scope = useMemo(
    () => ({ conversationId, path, session, view }),
    [conversationId, path, session, view],
  )
  const [read, setRead] = useState<{
    scope: typeof scope
    revision: number
    pages: T[]
    failed: boolean
  }>()
  useEffect(() => {
    if (!scope.path) return
    const controller = new AbortController()
    async function load() {
      const pages: T[] = []
      let after: string | null = null
      do {
        const suffix = after
          ? (scope.path!.includes('?') ? '&' : '?') + 'after=' + encodeURIComponent(after)
          : ''
        const page: T = await teamRequest(scope.path! + suffix, 'GET', undefined, controller.signal)
        if (page?.conversationId !== scope.conversationId || !Array.isArray(page.items))
          throw Error('unexpected_conversation_page')
        if (page.next !== null && !advances(page.next, after)) throw Error('invalid_source_cursor')
        pages.push(page)
        after = page.next
      } while (after && !controller.signal.aborted)
      if (!controller.signal.aborted) setRead({ scope, revision, pages, failed: false })
    }
    void load().catch(() => {
      if (!controller.signal.aborted) setRead({ scope, revision, pages: [], failed: true })
    })
    return () => controller.abort()
  }, [scope, revision, advances])
  return {
    current: !!path && read?.scope === scope && read.revision === revision,
    failed: read?.scope === scope && read.failed,
    pages:
      path &&
      read &&
      read.scope.conversationId === conversationId &&
      read.scope.view === view &&
      read.scope.session === session
        ? read.pages
        : undefined,
  }
}
