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
  const reload = useRef<() => void>()
  const refresh = useCallback(() => reload.current?.(), [])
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
    const session = owner.sessionId
    let active: AbortController | undefined
    let checkAgain = false
    function cancel() {
      active?.abort()
      active = undefined
      checkAgain = false
    }
    async function read() {
      if (active) {
        // Share the pending read and check once more for changes since it began.
        checkAgain = true
        return
      }
      const controller = new AbortController()
      active = controller
      try {
        const data = await teamRequest<T>(path, 'GET', undefined, controller.signal)
        if (!controller.signal.aborted) accept(data)
      } catch (error) {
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
          error: (error as Error).message,
        }))
      } finally {
        if (active === controller) {
          active = undefined
          if (checkAgain) {
            checkAgain = false
            void read()
          }
        }
      }
    }
    function invalidate() {
      cancel()
      void read()
    }
    reload.current = invalidate
    const feed = observeWorkbench(owner, {
      snapshot: read,
      refresh: read,
      notice: (n) => {
        if (n.type === 'reset' || (n.type === 'change' && n.change.kind === kind)) invalidate()
      },
      clear: () => {
        cancel()
        setLast(undefined)
      },
    })
    feed.watch([])
    void read()
    return () => {
      reload.current = undefined
      cancel()
      feed.close()
    }
  }, [owner, path, accept, kind])
  const result = owner && last?.session === owner.sessionId ? last : undefined
  return { data: result?.data, error: result?.error, refresh, accept }
}
