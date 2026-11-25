import { useCallback, useEffect, useRef, useState } from 'react'

export type DirectoryReader = (signal: AbortSignal) => Promise<void>

/** Share one refresh cycle across the opened folders. Never queue a timer behind a slow Node. */
export function useDirectoryRefresh(visible: boolean) {
  const [automatic, setAutomatic] = useState(true)
  const readers = useRef(new Set<DirectoryReader>())
  const queued = useRef(Promise.resolve())
  const manual = useRef<AbortController>()
  const observe = useCallback((reader: DirectoryReader) => {
    readers.current.add(reader)
    return () => {
      readers.current.delete(reader)
    }
  }, [])
  const enqueue = useCallback((signal: AbortSignal) => {
    const read = async () => {
      for (const reader of [...readers.current]) {
        if (signal.aborted) break
        if (readers.current.has(reader)) await reader(signal)
      }
    }
    const cycle = queued.current.then(read, read)
    queued.current = cycle
    return cycle
  }, [])
  const refresh = useCallback(async () => {
    if (manual.current) return
    const request = new AbortController()
    manual.current = request
    try {
      await enqueue(request.signal)
    } finally {
      if (manual.current === request) manual.current = undefined
    }
  }, [enqueue])
  useEffect(
    () => () => {
      manual.current?.abort()
    },
    [],
  )
  useEffect(() => {
    if (!visible || !automatic) return
    let timer: number | undefined
    let observing: AbortController | undefined
    function stop() {
      window.clearTimeout(timer)
      observing?.abort()
    }
    function watch() {
      stop()
      if (document.visibilityState !== 'visible') return
      const request = new AbortController()
      observing = request
      const tick = async () => {
        await enqueue(request.signal)
        if (!request.signal.aborted) timer = window.setTimeout(tick, 3000)
      }
      void tick()
    }
    watch()
    document.addEventListener('visibilitychange', watch)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', watch)
    }
  }, [automatic, visible, enqueue])
  return { observe, automatic, setAutomatic, refresh }
}
