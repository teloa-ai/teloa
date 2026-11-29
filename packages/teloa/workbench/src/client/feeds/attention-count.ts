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
    const controller = new AbortController()
    let current = 0
    let reading = false
    let queued = false
    const show = (count: number) => {
      if (!controller.signal.aborted) setLast({ session: owner.sessionId, count })
    }
    const refresh = () => {
      if (controller.signal.aborted) return
      if (reading) {
        queued = true
        return
      }
      reading = true
      const revision = current
      void teamRequest<{ pending: number }>(
        '/workbench/attention/count',
        'GET',
        undefined,
        controller.signal,
      )
        .then((value) => {
          if (current === revision) show(value.pending)
        })
        .catch((error) => {
          if (
            !controller.signal.aborted &&
            error instanceof TeamRequestError &&
            error.status === 401
          )
            refreshSession?.(owner.sessionId)
        })
        .finally(() => {
          reading = false
          if (queued) {
            queued = false
            refresh()
          }
        })
    }
    const feed = observeWorkbench(owner, {
      snapshot: (value) => {
        current++
        queued = false
        show(value.attention.pending)
      },
      notice: (n) => {
        if (
          n.type === 'change' &&
          (n.change.kind === 'attentionChanged' || n.change.kind === 'workChanged')
        ) {
          current++
          refresh()
        }
      },
      refresh,
      clear: (reason) => {
        current++
        queued = false
        if (!controller.signal.aborted) {
          setLast(undefined)
          refreshSession?.(reason === 'signed-out' ? owner.sessionId : undefined)
        }
      },
    })
    refresh()
    return () => {
      controller.abort()
      feed.close()
    }
  }, [owner, refreshSession])
  return last && last.session === owner?.sessionId ? last.count : undefined
}
