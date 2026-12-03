import { useEffect, useMemo, useState } from 'react'
import type { ContextMetrics, ContextPanel, ConversationActivity } from '@teloa/protocol'
import { useBusinessRead } from '../../business/read.tsx'

type ViewData = { metrics: ContextMetrics; panel: ContextPanel; activity: ConversationActivity }
const busyDelays = [300, 600, 1200, 2400, 4800] as const

/** A busy Node still owns the previous immutable read. Retry only that transient response. */
export function useNativeSessionRead<K extends keyof ViewData>(
  conversation: string | undefined,
  view: K,
  revision: number,
) {
  const path = conversation
    ? '/conversations/' + conversation + '/context-inspection?view=' + view
    : null
  const selection = useMemo(() => ({ path, revision }), [path, revision])
  const [retry, setRetry] = useState<{ selection: typeof selection; count: number }>()
  const count = retry?.selection === selection ? retry.count : 0
  const stamp = revision * (busyDelays.length + 1) + count
  const read = useBusinessRead<{ data: ViewData[K] | null }>(path, stamp, true)
  const delay = read.error === 'context_busy' ? busyDelays[count] : undefined
  const settled = 'revision' in read && read.revision === stamp
  useEffect(() => {
    if (delay === undefined || !settled) return
    const timer = window.setTimeout(() => setRetry({ selection, count: count + 1 }), delay)
    return () => window.clearTimeout(timer)
  }, [selection, count, delay, settled])
  if (read.error === 'context_busy' && (delay !== undefined || !settled))
    return { data: undefined, error: undefined }
  return read
}
