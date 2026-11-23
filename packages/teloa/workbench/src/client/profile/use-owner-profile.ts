import { useCallback, useEffect, useRef, useState } from 'react'
import type { OwnerProfile, WorkbenchChange } from '@teloa/protocol'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { observeWorkbench } from '../feeds/shared-events.ts'
import { TeamRequestError, teamRequest } from '../teams-client.ts'

export function useOwnerProfile(owner: DirectoryOwner | undefined) {
  return useOwnerSetting<OwnerProfile>(owner, '/api/settings/profile', 'profileChanged')
}

export function useOwnerSetting<T extends { revision: number }>(
  owner: DirectoryOwner | undefined,
  path: string,
  kind: WorkbenchChange['kind'],
) {
  const [tick, setTick] = useState(0),
    refresh = useCallback(() => setTick((n) => n + 1), [])
  const [last, setLast] = useState<{ session: string; data?: T; error?: string }>()
  const session = owner?.sessionId
  const currentSession = useRef(session)
  currentSession.current = session
  const accept = useCallback(
    (data: T) => {
      if (!session || currentSession.current !== session) return
      setLast((previous) =>
        previous?.session === session && previous.data && previous.data.revision > data.revision
          ? previous
          : { session, data },
      )
    },
    [session],
  )
  useEffect(() => {
    if (!owner) return
    const feed = observeWorkbench(owner, {
      snapshot: refresh,
      refresh,
      notice: (n) => {
        if (n.type === 'reset' || (n.type === 'change' && n.change.kind === kind)) refresh()
      },
      clear: () => setLast(undefined),
    })
    feed.watch([])
    return () => feed.close()
  }, [owner, refresh, kind])
  useEffect(() => {
    if (!owner) return
    const controller = new AbortController(),
      session = owner.sessionId
    void teamRequest<T>(path, 'GET', undefined, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) accept(data)
      },
      (error: Error) => {
        if (controller.signal.aborted) return
        const unavailable = !(error instanceof TeamRequestError) || error.status >= 500
        setLast((previous) => ({
          session,
          ...((kind === 'displayChanged' || kind === 'marketCategoriesChanged') &&
          unavailable &&
          previous?.session === session &&
          previous.data
            ? { data: previous.data }
            : {}),
          error: error.message,
        }))
      },
    )
    return () => controller.abort()
  }, [owner, tick, path, accept, kind])
  const result = owner && last?.session === owner.sessionId ? last : undefined
  return { data: result?.data, error: result?.error, refresh, accept }
}
