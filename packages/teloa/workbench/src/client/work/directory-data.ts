import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DeploymentSession, WorkDirectoryPage } from '@teloa/protocol'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { observeWorkbench } from '../feeds/shared-events.ts'
export type DirectoryOwner = Extract<DeploymentSession, { status: 'signed-in' }>

export function useDirectorySearch(query: string) {
  const value = query.trim()
  const [applied, setApplied] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setApplied(value), 140)
    return () => clearTimeout(timer)
  }, [value])
  return applied
}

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
/** First pages shared only by readers of this mounted directory and its current revision. */
export function useDirectoryFirstPages<T>(scope: string, revision: number) {
  const source = useMemo(() => {
    type Page = WorkDirectoryPage<T>
    type Entry = { pending?: Promise<Page>; page?: Page; confirmedAt: number }
    const entries = new Map<string, Entry>()
    let controller = new AbortController()
    function clear() {
      entries.clear()
      controller.abort()
      controller = new AbortController()
    }
    function invalidate(path: string, reason: unknown) {
      if (reason instanceof TeamRequestError && (reason.status === 401 || reason.status === 403))
        clear()
      else entries.delete(path)
    }
    return {
      scope,
      peek: (path: string) => entries.get(path)?.page,
      read(path: string) {
        const entry = entries.get(path) ?? { confirmedAt: 0 }
        if (entry.pending) return entry.pending
        // A tab can miss message events for other conversations. Recheck older snapshots on entry.
        if (entry.page && performance.now() - entry.confirmedAt < 5_000)
          return Promise.resolve(entry.page)
        const request = teamRequest<Page>(path, 'GET', undefined, controller.signal)
        entry.pending = request
        entries.set(path, entry)
        void request.then(
          (page) => {
            entry.page = page
            entry.confirmedAt = performance.now()
            delete entry.pending
          },
          (reason: unknown) => {
            if (entries.get(path) === entry) invalidate(path, reason)
          },
        )
        return request
      },
      invalidate,
      clear,
    }
  }, [scope, revision])
  useEffect(() => () => source.clear(), [source])
  return source
}

export type DirectoryFirstPages<T> = ReturnType<typeof useDirectoryFirstPages<T>>

async function appendPage<T extends { id: string }>(
  path: string,
  previous: WorkDirectoryPage<T>,
  cursor: string,
  cursorParameter: string,
  signal: AbortSignal,
): Promise<WorkDirectoryPage<T>> {
  const next = await teamRequest<WorkDirectoryPage<T>>(
    path + (path.includes('?') ? '&' : '?') + cursorParameter + '=' + encodeURIComponent(cursor),
    'GET',
    undefined,
    signal,
  )
  const unique = new Map(previous.items.map((row) => [row.id, row]))
  for (const row of next.items) unique.set(row.id, row)
  return {
    ...next,
    items: [...unique.values()],
    total: next.items.length ? next.total : previous.total,
  }
}

/** Every page of a refreshed range uses cursors from that same read and filter. */
export function useDirectoryPages<T extends { id: string }>(
  path: string | null,
  revision: number,
  {
    preserveVisibleRange = false,
    cursorParameter = 'cursor',
    firstPages,
  }: {
    preserveVisibleRange?: boolean
    cursorParameter?: string
    firstPages?: DirectoryFirstPages<T> | undefined
  } = {},
) {
  const selection = useMemo(() => ({ path }), [path, firstPages?.scope])
  const [data, setData] = useState<{
    selection: typeof selection
    revision: number
    page: WorkDirectoryPage<T>
  }>()
  const [failure, setFailure] = useState<{ selection: typeof selection; reason: string }>()
  const [loadingMore, setLoadingMore] = useState(false)
  const [deferred, setDeferred] = useState<{ selection: typeof selection; count: number }>()
  const controller = useRef<AbortController>()
  const requestedRows = useRef(0)
  const selected = data?.selection === selection ? data : undefined
  const live = selected?.page ?? (path ? firstPages?.peek(path) : undefined)
  const fresh = !!live && selected?.revision === revision
  const error = failure?.selection === selection ? failure.reason : undefined
  useLayoutEffect(() => {
    requestedRows.current = live?.items.length ?? 0
  }, [live])
  const fail = useCallback(
    (error: Error) => {
      if (selection.path) firstPages?.invalidate(selection.path, error)
      if (error instanceof TeamRequestError && [401, 403, 404].includes(error.status))
        setData(undefined)
      setFailure({ selection, reason: error.message })
    },
    [selection, firstPages],
  )
  useEffect(() => {
    const { path } = selection
    if (path === null) return
    const current = new AbortController()
    controller.current = current
    setLoadingMore(false)
    const count = preserveVisibleRange ? requestedRows.current : 0
    async function reload(endpoint: string) {
      let page = firstPages
        ? await firstPages.read(endpoint)
        : await teamRequest<WorkDirectoryPage<T>>(endpoint, 'GET', undefined, current.signal)
      if (current.signal.aborted) return
      while (page.next && page.items.length < count) {
        page = await appendPage(endpoint, page, page.next, cursorParameter, current.signal)
      }
      if (!current.signal.aborted) {
        setData({ selection, revision, page })
        setFailure(undefined)
      }
    }
    void reload(path).catch((error: Error) => {
      if (!current.signal.aborted) fail(error)
    })
    return () => current.abort()
  }, [selection, revision, preserveVisibleRange, cursorParameter, firstPages, fail])
  const fetchMore = useCallback(async () => {
    const current = controller.current
    if (
      selection.path === null ||
      !live?.next ||
      !fresh ||
      loadingMore ||
      !current ||
      current.signal.aborted
    )
      return
    // A refresh can replace this read before the next page reaches the screen.
    if (preserveVisibleRange) requestedRows.current = live.items.length + 1
    setLoadingMore(true)
    try {
      const page = await appendPage(
        selection.path,
        live,
        live.next,
        cursorParameter,
        current.signal,
      )
      if (!current.signal.aborted) {
        setData((previous) => (previous?.page === live ? { ...previous, page } : previous))
        setFailure(undefined)
      }
    } catch (e) {
      if (!current.signal.aborted) {
        // A refresh during retry must still cover the page the user requested.
        fail(e as Error)
      }
    } finally {
      if (!current.signal.aborted) setLoadingMore(false)
    }
  }, [cursorParameter, fail, fresh, live, loadingMore, preserveVisibleRange, selection])
  useEffect(() => {
    if (!deferred || (deferred.selection === selection && !fresh && !error)) return
    setDeferred(undefined)
    if (deferred.selection === selection && fresh && !error && live.items.length < deferred.count)
      void fetchMore()
  }, [deferred, error, fetchMore, fresh, live, selection])
  async function more() {
    if (deferred?.selection === selection) return
    if (!fresh && preserveVisibleRange && live?.next && !error) {
      setDeferred({ selection, count: live.items.length + 1 })
      return
    }
    await fetchMore()
  }
  return {
    page: live,
    fresh,
    error,
    more,
    loadingMore: loadingMore || deferred?.selection === selection,
  }
}
