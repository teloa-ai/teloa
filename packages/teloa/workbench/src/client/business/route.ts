import { useSyncExternalStore } from 'react'
const prefix = '#business?'
export function isBusinessLocation() {
  return location.hash.startsWith(prefix)
}
function listen(changed: () => void) {
  window.addEventListener('hashchange', changed)
  return () => window.removeEventListener('hashchange', changed)
}
export function useBusinessLocation() {
  const hash = useSyncExternalStore(listen, () => location.hash)
  return new URLSearchParams(hash.startsWith(prefix) ? hash.slice(prefix.length) : '')
}
export function businessLink(params: URLSearchParams, changes: Record<string, string | null>) {
  const next = new URLSearchParams(params)
  for (const [key, value] of Object.entries(changes)) {
    if (value) next.set(key, value)
    else next.delete(key)
  }
  return prefix + next.toString()
}
export function navigate(params: URLSearchParams, changes: Record<string, string | null>) {
  location.hash = businessLink(params, changes)
}
