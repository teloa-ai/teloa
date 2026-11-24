import { useSyncExternalStore } from 'react'
import type { FixedMaterialRef } from '@teloa/protocol'
import { setWorkbenchHash } from '../route-query.ts'

export function showMaterialInfo(open: boolean) {
  const query = new URLSearchParams(location.hash.split('?')[1])
  if (!query.has('id')) return
  if (open) query.set('info', '1')
  else query.delete('info')
  setWorkbenchHash('#materials?' + query, 'replace')
}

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
