import { useSyncExternalStore } from 'react'
export function isGroupRoute(hash: string) {
  return /^#groups(?:\?|$)/.test(hash)
}
export function groupLink(id?: string) {
  return '#groups' + (id ? '?' + new URLSearchParams({ group: id }) : '')
}
const subscribe = (update: () => void) => {
  window.addEventListener('hashchange', update)
  return () => window.removeEventListener('hashchange', update)
}
export function useGroupRoute() {
  const hash = useSyncExternalStore(subscribe, () =>
    isGroupRoute(location.hash) ? location.hash : '',
  )
  return { open: !!hash, id: new URLSearchParams(hash.split('?')[1]).get('group') }
}
