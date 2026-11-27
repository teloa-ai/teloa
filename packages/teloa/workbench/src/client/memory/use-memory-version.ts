import { useMemo, useState } from 'react'
import { memoryVersion, type MemoryScope } from '@teloa/protocol'
import { useBusinessRead } from '../business/read.tsx'

export function memoryRoot(scope: MemoryScope) {
  return '/api/memories/' + scope.kind + '/' + (scope.kind === 'private' ? 'self' : scope.id)
}

export function useMemoryVersion(
  scope: MemoryScope | null,
  entry: string | undefined,
  version: number | undefined,
  revision: number,
) {
  const root = scope && memoryRoot(scope)
  const path =
    root && entry && version !== undefined ? root + '/' + entry + '/versions/' + version : null
  const schema = useMemo(
    () =>
      memoryVersion.refine(
        (v) => memoryRoot(v.scope) === root && v.id === entry && v.version === version,
      ),
    [root, entry, version],
  )
  const [attempt, setAttempt] = useState(0)
  return {
    ...useBusinessRead(path, revision + attempt, false, schema),
    retry: () => setAttempt((n) => n + 1),
  }
}
