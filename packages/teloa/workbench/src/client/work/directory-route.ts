import { useSyncExternalStore } from 'react'
export type DirectoryKind = 'tasks' | 'plans'
export function directoryKind(hash: string): DirectoryKind | undefined {
  if (/^#tasks(?:\?|$)/.test(hash)) return 'tasks'
  if (/^#plans(?:\?|$)/.test(hash)) return 'plans'
}
export function directoryLink(
  kind: DirectoryKind,
  values: Record<string, string | null | undefined> = {},
) {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(values)) if (v) params.set(k, v)
  return '#' + kind + (params.size ? '?' + params : '')
}
function listen(fn: () => void) {
  window.addEventListener('hashchange', fn)
  return () => window.removeEventListener('hashchange', fn)
}
export function useDirectorySelection(kind: DirectoryKind) {
  const hash = useSyncExternalStore(listen, () => location.hash)
  const params = new URLSearchParams(directoryKind(hash) === kind ? hash.split('?')[1] : '')
  return {
    item: params.get('item'),
    handoff: params.get('handoff'),
    through: params.get('through'),
    reportVersion: /^[1-9][0-9]{0,8}$/.test(params.get('report') ?? '')
      ? Number(params.get('report'))
      : null,
    team: params.get('team') ?? '',
    plan: params.get('plan') ?? '',
    select: (item: string | null, team: string | null, plan?: string | null) => {
      location.hash = directoryLink(kind, { item, team, plan })
    },
  }
}
