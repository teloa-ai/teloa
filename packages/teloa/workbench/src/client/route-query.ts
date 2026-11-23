import { useSyncExternalStore } from 'react'

function subscribe(change: () => void) {
  window.addEventListener('hashchange', change)
  return () => window.removeEventListener('hashchange', change)
}
export function useWorkbenchHash() {
  return useSyncExternalStore(subscribe, () => location.hash)
}
export function useRouteQuery(page: string) {
  const hash = useWorkbenchHash()
  return new URLSearchParams(hash.startsWith('#' + page + '?') ? hash.slice(page.length + 2) : '')
}
