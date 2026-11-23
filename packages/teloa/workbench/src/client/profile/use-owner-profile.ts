import { useCallback, useEffect, useState } from 'react'
import type { OwnerProfile } from '@teloa/protocol'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { observeWorkbench } from '../feeds/shared-events.ts'
import { teamRequest } from '../teams-client.ts'

export function useOwnerProfile(owner: DirectoryOwner | undefined) {
  const [tick, setTick] = useState(0),
    refresh = useCallback(() => setTick((n) => n + 1), [])
  const [last, setLast] = useState<{ session: string; data?: OwnerProfile; error?: string }>()
  useEffect(() => {
    if (!owner) return
    const feed = observeWorkbench(owner, {
      snapshot: refresh,
      refresh,
      notice: (n) => {
        if (n.type === 'reset' || (n.type === 'change' && n.change.kind === 'profileChanged'))
          refresh()
      },
      clear: () => setLast(undefined),
    })
    feed.watch([])
    return () => feed.close()
  }, [owner, refresh])
  useEffect(() => {
    if (!owner) return
    const controller = new AbortController(),
      session = owner.sessionId
    void teamRequest<OwnerProfile>(
      '/api/settings/profile',
      'GET',
      undefined,
      controller.signal,
    ).then(
      (data) => {
        if (!controller.signal.aborted) setLast({ session, data })
      },
      (error: Error) => {
        if (!controller.signal.aborted) setLast({ session, error: error.message })
      },
    )
    return () => controller.abort()
  }, [owner, tick])
  const result = owner && last?.session === owner.sessionId ? last : undefined
  return { data: result?.data, error: result?.error, refresh }
}
