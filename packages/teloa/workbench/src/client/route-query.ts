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

export function setWorkbenchHash(target: string, mode: 'push' | 'replace', state: unknown = null) {
  if (target === location.hash) return
  const oldURL = location.href
  if (mode === 'replace') history.replaceState(state, '', target)
  else history.pushState(state, '', target)
  window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: location.href }))
}
