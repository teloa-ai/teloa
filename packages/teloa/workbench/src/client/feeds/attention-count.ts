import { useEffect, useState } from 'react'
import type { DeploymentSession } from '@teloa/protocol'
import { observeWorkbench } from './shared-events.ts'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
type Owner = Extract<DeploymentSession, { status: 'signed-in' }>
export function useAttentionCount(
  owner: Owner | undefined,
  refreshSession: ((endedSessionId?: string) => void) | undefined,
) {
  const [last, setLast] = useState<{ session: string; count: number }>()
  useEffect(() => {
    if (!owner) return
    let current = 0,
      active = true
    const show = (count: number) => {
      if (active) setLast({ session: owner.sessionId, count })
    }
    const refresh = () => {
      const revision = ++current
      void teamRequest<{ pending: number }>('/workbench/attention/count')
        .then((value) => {
          if (current === revision) show(value.pending)
        })
        .catch((error) => {
          if (active && error instanceof TeamRequestError && error.status === 401)
            refreshSession?.(owner.sessionId)
        })
    }
    const feed = observeWorkbench(owner, {
      snapshot: (value) => {
        current++
        show(value.attention.pending)
      },
      notice: (n) => {
        if (
          n.type === 'change' &&
          (n.change.kind === 'attentionChanged' || n.change.kind === 'workChanged')
        )
          refresh()
      },
      refresh,
      clear: (reason) => {
        current++
        if (active) {
          setLast(undefined)
          refreshSession?.(reason === 'signed-out' ? owner.sessionId : undefined)
        }
      },
    })
    refresh()
    return () => {
      active = false
      feed.close()
    }
  }, [owner, refreshSession])
  return last && last.session === owner?.sessionId ? last.count : undefined
}
