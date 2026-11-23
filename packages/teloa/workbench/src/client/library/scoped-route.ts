import { useSyncExternalStore } from 'react'
import type { FixedMaterialRef } from '@teloa/protocol'

function subscribe(change: () => void) {
  window.addEventListener('hashchange', change)
  return () => window.removeEventListener('hashchange', change)
}
export function useMaterialRoute() {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  return new URLSearchParams(hash.startsWith('#materials?') ? hash.slice(11) : '')
}
export function scopedLibraryLink(
  team: string,
  employee: string | null,
  edition?: Pick<FixedMaterialRef, 'documentId' | 'version'>,
  task?: string,
) {
  const query = new URLSearchParams({ team })
  if (employee) query.set('employee', employee)
  else query.set('view', 'team')
  if (task) query.set('task', task)
  if (edition) {
    query.set('id', edition.documentId)
    query.set('version', String(edition.version))
  }
  return '#materials?' + query
}
