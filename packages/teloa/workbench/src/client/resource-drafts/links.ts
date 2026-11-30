import type { CreateResourceDraft, ResourceDraft } from '@teloa/protocol'
export function authoringLink(
  team: string | null,
  origin: CreateResourceDraft['origin'],
  id?: string,
) {
  const params = new URLSearchParams({ section: 'builder', origin, build: team ? 'team' : 'new' })
  if (team) params.set('team', team)
  if (id) params.set('draft', id)
  return '#business?' + params.toString()
}
export function draftOrigin(value: string | null): CreateResourceDraft['origin'] {
  switch (value) {
    case 'home':
    case 'conversation':
    case 'market':
    case 'employees':
    case 'work':
    case 'plans':
    case 'library':
      return value
    default:
      return 'business'
  }
}
export function originLink(draft: ResourceDraft) {
  const team = draft.targetTeamId
  switch (draft.origin) {
    case 'conversation': {
      if (!draft.originConversationId) return '#assistant'
      const source = new URLSearchParams({ conversation: draft.originConversationId })
      if (draft.originMessageId) source.set('message', draft.originMessageId)
      return '#' + source.toString()
    }
    case 'market':
      return '#market?'
    case 'employees':
      return '#employees' + (team ? '?team=' + team : '')
    case 'work':
      return '#tasks' + (team ? '?team=' + team : '')
    case 'plans':
      return '#plans' + (team ? '?team=' + team : '')
    case 'library':
      return team ? '#materials?view=team&team=' + team : '#materials'
    case 'business':
      return '#business?' + (team ? 'team=' + team : '')
    case 'home':
      return '#home'
  }
}
