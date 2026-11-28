import { useSyncExternalStore } from 'react'
export function isGroupRoute(hash: string) {
  return /^#groups(?:\?|$)/.test(hash)
}
export type GroupPanel = 'overview' | 'members'
export function groupLink(id?: string, message?: string, panel?: GroupPanel) {
  return (
    '#groups' +
    (id
      ? '?' +
        new URLSearchParams({ group: id, ...(message && { message }), ...(panel && { panel }) })
      : '')
  )
}
const subscribe = (update: () => void) => {
  window.addEventListener('hashchange', update)
  return () => window.removeEventListener('hashchange', update)
}
export function useGroupRoute() {
  const hash = useSyncExternalStore(subscribe, () =>
    isGroupRoute(location.hash) ? location.hash : '',
  )
  const params = new URLSearchParams(hash.split('?')[1])
  const value = params.get('panel')
  const panel: GroupPanel | null = value === 'overview' || value === 'members' ? value : null
  return { open: !!hash, id: params.get('group'), message: params.get('message'), panel }
}
