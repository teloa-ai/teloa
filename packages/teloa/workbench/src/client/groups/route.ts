import { useSyncExternalStore } from 'react'
export function isGroupRoute(hash: string) {
  return /^#groups(?:\?|$)/.test(hash)
}
export function groupLink(id?: string, message?: string) {
  return (
    '#groups' +
    (id ? '?' + new URLSearchParams({ group: id, ...(message ? { message } : {}) }) : '')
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
  return { open: !!hash, id: params.get('group'), message: params.get('message') }
}
