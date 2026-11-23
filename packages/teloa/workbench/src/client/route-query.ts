import { useSyncExternalStore } from 'react'

function subscribe(change: () => void) {
  window.addEventListener('hashchange', change)
  return () => window.removeEventListener('hashchange', change)
}
export function useRouteQuery(page: string) {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  return new URLSearchParams(hash.startsWith('#' + page + '?') ? hash.slice(page.length + 2) : '')
}
