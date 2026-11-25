import { useSyncExternalStore } from 'react'
export const isProjectRoute = (hash: string) => /^#projects(?:\?|$)/.test(hash)
export function projectLink(
  id?: string | null,
  team?: string | null,
  material?: string | null,
  archivedChats = false,
) {
  const params = new URLSearchParams()
  if (id) params.set('project', id)
  if (material) params.set('material', material)
  if (team) params.set('team', team)
  if (archivedChats) params.set('conversations', 'archived')
  return '#projects' + (params.size ? '?' + params : '')
}
const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}
export function useProjectRoute() {
  const route = useSyncExternalStore(subscribe, () =>
    isProjectRoute(location.hash) ? location.hash : '',
  )
  const params = new URLSearchParams(route.split('?')[1])
  return {
    id: params.get('project'),
    team: params.get('team'),
    material: params.get('material'),
    archivedChats: params.get('conversations') === 'archived',
  }
}
