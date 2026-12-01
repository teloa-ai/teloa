import { projectStates, type ProjectState } from '@teloa/protocol'
import { useRouteQuery } from '../route-query.ts'
export const isProjectRoute = (hash: string) => /^#projects(?:\?|$)/.test(hash)
export const projectReviewLink = (id: string) => '#attention?' + new URLSearchParams({ item: id })
type DirectoryFilters = { state?: ProjectState | undefined; query?: string }
export function projectLink(
  id?: string | null,
  team?: string | null,
  material?: string | null,
  archivedChats = false,
  filters: DirectoryFilters = {},
) {
  const params = new URLSearchParams()
  if (id) params.set('project', id)
  if (material) params.set('material', material)
  if (team) params.set('team', team)
  if (archivedChats) params.set('conversations', 'archived')
  if (filters.state) params.set('state', filters.state)
  if (filters.query) params.set('q', filters.query)
  return '#projects' + (params.size ? '?' + params : '')
}
export function useProjectRoute() {
  const params = useRouteQuery('projects')
  return {
    id: params.get('project'),
    team: params.get('team'),
    material: params.get('material'),
    milestoneDelivery: params.get('delivery'),
    archivedChats: params.get('conversations') === 'archived',
    filters: {
      state: projectStates.find((value) => value === params.get('state')),
      query: (params.get('q') ?? '').slice(0, 240),
    },
  }
}

export function projectMilestoneLink(project: string, delivery: string | null, from = '') {
  const params = new URLSearchParams(isProjectRoute(from) ? from.split('?')[1] : undefined)
  if (params.get('project') !== project) {
    params.delete('material')
    params.set('project', project)
  }
  if (delivery) params.set('delivery', delivery)
  else params.delete('delivery')
  return '#projects?' + params
}
