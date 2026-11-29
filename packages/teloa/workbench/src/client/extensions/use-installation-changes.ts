import { useCallback, useEffect, useState } from 'react'
import { observeWorkbench } from '../feeds/shared-events.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'

export function useInstallationChanges(owner: DirectoryOwner) {
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((n) => n + 1), [])
  useEffect(() => {
    const feed = observeWorkbench(owner, {
      snapshot: refresh,
      refresh,
      clear: refresh,
      notice: (event) => {
        if (
          event.type === 'reset' ||
          (event.type === 'change' && event.change.kind === 'workChanged')
        )
          refresh()
      },
    })
    feed.watch([])
    return () => feed.close()
  }, [owner, refresh])
  return { revision, refresh }
}
