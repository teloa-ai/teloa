export type SessionBrowserStopState = 'ready' | 'unconfirmed' | 'isolated'
export type SessionBrowserStopSnapshot = {
  status: SessionBrowserStopState | 'loading' | 'failed'
  checking: boolean
}
export function readSessionBrowserStopState(value: unknown): SessionBrowserStopState {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== 1 ||
    !('state' in value) ||
    !['ready', 'unconfirmed', 'isolated'].includes(value.state as string)
  )
    throw Error('Invalid browser stop status.')
  return value.state as SessionBrowserStopState
}

/** 调用方按当前会话、环境和能力提供读口；状态变化后重新核对。 */
export function createSessionBrowserStopReader(
  read: () => Promise<unknown>,
  subscribeActivity: (listener: () => void) => () => void,
  canRead: () => boolean,
) {
  let snapshot: SessionBrowserStopSnapshot = { status: 'loading', checking: true },
    generation = 0,
    attached = false
  let pending: { again: boolean; promise: Promise<void> } | undefined
  const listeners = new Set<() => void>()
  const update = (next: SessionBrowserStopSnapshot) => {
    snapshot = next
    for (const listener of listeners) listener()
  }
  const waitForBinding = () => {
    generation++
    pending = undefined
    if (snapshot.status !== 'loading' || snapshot.checking)
      update({ status: 'loading', checking: false })
  }
  const check = (): Promise<void> => {
    if (!attached) return Promise.resolve()
    if (!canRead()) {
      waitForBinding()
      return Promise.resolve()
    }
    if (pending) {
      pending.again = true
      return pending.promise
    }
    const current = generation,
      job = { again: false, promise: Promise.resolve() }
    pending = job
    update({ ...snapshot, checking: true })
    job.promise = (async () => {
      do {
        job.again = false
        let status: SessionBrowserStopSnapshot['status']
        // 失败保留可重试提示；丢弃本轮已合并的旧活动，避免取消读取后立即再发请求。
        try {
          status = readSessionBrowserStopState(await read())
        } catch {
          status = 'failed'
          job.again = false
        }
        if (!attached || current !== generation) return
        if (!canRead()) {
          waitForBinding()
          return
        }
        update({ status, checking: job.again })
      } while (job.again)
    })().finally(() => {
      if (pending === job) {
        pending = undefined
        if (job.again) void check()
      }
    })
    return job.promise
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    check,
    attach: () => {
      attached = true
      generation++
      pending = undefined
      update({ status: 'loading', checking: true })
      const off = subscribeActivity(() => {
        void check()
      })
      void check()
      return () => {
        attached = false
        generation++
        pending = undefined
        off()
      }
    },
  }
}
export type SessionBrowserStopReader = ReturnType<typeof createSessionBrowserStopReader>
