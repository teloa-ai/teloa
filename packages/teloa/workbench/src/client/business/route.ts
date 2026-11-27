import { createContext, useContext, useSyncExternalStore } from 'react'
const prefix = '#business?'
export const BusinessNavigationContext = createContext<{
  location?: string
  follow: (href: string) => void
} | null>(null)
export function isBusinessLocation() {
  return location.hash.startsWith(prefix)
}
function listen(changed: () => void) {
  window.addEventListener('hashchange', changed)
  return () => window.removeEventListener('hashchange', changed)
}
export function useBusinessLocation() {
  const navigation = useContext(BusinessNavigationContext)
  const browserHash = useSyncExternalStore(listen, () => location.hash)
  const hash = navigation?.location ?? browserHash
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
export function useBusinessNavigate() {
  const follow = useBusinessFollow()
  return (params: URLSearchParams, changes: Record<string, string | null>) =>
    follow(businessLink(params, changes))
}
const openInWorkbench = (href: string) => {
  location.hash = href
}
export function useBusinessFollow() {
  return useContext(BusinessNavigationContext)?.follow ?? openInWorkbench
}
