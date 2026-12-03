import { useCallback, useEffect, useState } from 'react'
import type { DeploymentComponents } from '@teloa/protocol'
import { useBusinessRead } from '../business/read.tsx'
import { observeWorkbench } from '../feeds/shared-events.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'
export function useDeploymentComponents(owner: DirectoryOwner) {
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((v) => v + 1), [])
  const result = useBusinessRead<DeploymentComponents>('/api/deployment/components', revision, true)
  useEffect(() => {
    const feed = observeWorkbench(owner, {
      snapshot: refresh,
      refresh,
      clear: refresh,
      notice: (n) => {
        if (
          n.type === 'reset' ||
          (n.type === 'change' && n.change.kind === 'nodeAvailabilityChanged')
        )
          refresh()
      },
    })
    feed.watch([])
    return () => feed.close()
  }, [owner, refresh])
  return { ...result, refresh, revision }
}
