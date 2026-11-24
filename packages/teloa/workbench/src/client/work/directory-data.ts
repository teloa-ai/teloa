import { useCallback, useEffect, useRef, useState } from 'react'
import type { DeploymentSession, WorkDirectoryPage } from '@teloa/protocol'
import { teamRequest } from '../teams-client.ts'
import { observeWorkbench } from '../feeds/shared-events.ts'
export type DirectoryOwner = Extract<DeploymentSession, { status: 'signed-in' }>

export function useWorkChanges(
  owner: DirectoryOwner,
  selectedConversation: string | null,
  onSessionRefresh: () => void,
  includeMessages = false,
) {
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((n) => n + 1), [])
  useEffect(() => {
    const sub = observeWorkbench(owner, {
      snapshot: refresh,
      refresh,
      clear: onSessionRefresh,
      notice: (event) => {
        if (
          event.type === 'reset' ||
          (event.type === 'change' && (includeMessages || event.change.kind !== 'messageChanged'))
        )
          refresh()
      },
    })
    sub.watch(selectedConversation ? [selectedConversation] : [])
    window.addEventListener('focus', refresh)
    return () => {
      sub.close()
      window.removeEventListener('focus', refresh)
    }
  }, [owner, selectedConversation, refresh, onSessionRefresh, includeMessages])
  return { revision, refresh }
}
/** Filters and cursor belong to the same request. A late page for another team cannot append here. */
export function useDirectoryPages<T extends { id: string }>(path: string, revision: number) {
  const [data, setData] = useState<{ path: string; revision: number; page: WorkDirectoryPage<T> }>()
  const [failure, setFailure] = useState<{ path: string; reason: string }>()
  const [loadingMore, setLoadingMore] = useState(false)
  const controller = useRef<AbortController>()
  const live = data?.path === path ? data.page : undefined
  const fresh = !!live && data?.revision === revision
  useEffect(() => {
    const current = new AbortController()
    controller.current = current
    setFailure(undefined)
    setLoadingMore(false)
    void teamRequest<WorkDirectoryPage<T>>(path, 'GET', undefined, current.signal).then(
      (page) => {
        if (!current.signal.aborted) setData({ path, revision, page })
      },
      (e) => {
        if (!current.signal.aborted) setFailure({ path, reason: (e as Error).message })
      },
    )
    return () => current.abort()
  }, [path, revision])
  async function more() {
    const current = controller.current
    if (!live?.next || loadingMore || !current || current.signal.aborted) return
    setLoadingMore(true)
    try {
      const next = await teamRequest<WorkDirectoryPage<T>>(
        path + (path.includes('?') ? '&' : '?') + 'cursor=' + encodeURIComponent(live.next),
        'GET',
        undefined,
        current.signal,
      )
      if (!current.signal.aborted)
        setData((previous) => {
          if (previous?.path !== path || previous.page.next !== live.next) return previous
          const unique = new Map(previous.page.items.map((row) => [row.id, row]))
          for (const row of next.items) unique.set(row.id, row)
          return {
            path,
            revision: previous.revision,
            page: {
              items: [...unique.values()],
              next: next.next,
              total: next.items.length ? next.total : live.total,
            },
          }
        })
    } catch (e) {
      if (!current.signal.aborted) setFailure({ path, reason: (e as Error).message })
    } finally {
      if (!current.signal.aborted) setLoadingMore(false)
    }
  }
  return {
    page: live,
    fresh,
    error: failure?.path === path ? failure.reason : undefined,
    more,
    loadingMore,
  }
}
