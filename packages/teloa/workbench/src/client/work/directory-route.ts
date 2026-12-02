import { setWorkbenchHash, useRouteQuery } from '../route-query.ts'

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
interface DirectoryFilters {
  team: string
  employee: string
  state: string
  plan: string
  project: string
  archived: string
  q: string
}
export function useDirectorySelection(kind: DirectoryKind) {
  const params = useRouteQuery(kind)
  const item = params.get('item')
  const filters: DirectoryFilters = {
    team: params.get('team') ?? '',
    employee: params.get('employee') ?? '',
    state: params.get('state') ?? '',
    plan: kind === 'tasks' ? (params.get('plan') ?? '') : '',
    project: kind === 'tasks' ? (params.get('project') ?? '') : '',
    archived: kind === 'plans' && params.get('archived') === 'yes' ? 'yes' : '',
    q: params.get('q')?.slice(0, 240) ?? '',
  }
  const list = directoryLink(kind, { ...filters })
  return {
    ...filters,
    item,
    list,
    returnRows:
      history.state?.teloaWorkDirectory === list &&
      Number.isSafeInteger(history.state.teloaDirectoryRows) &&
      history.state.teloaDirectoryRows > 0
        ? Number(history.state.teloaDirectoryRows)
        : 0,
    handoff: params.get('handoff'),
    showExecutions: kind === 'tasks' && params.get('section') === 'executions',
    executionId: params.get('execution'),
    through: params.get('through'),
    reportVersion: /^[1-9][0-9]{0,8}$/.test(params.get('report') ?? '')
      ? Number(params.get('report'))
      : null,
    change: (patch: Partial<DirectoryFilters>, replace = false) =>
      setWorkbenchHash(directoryLink(kind, { ...filters, ...patch }), replace ? 'replace' : 'push'),
    reset: () => setWorkbenchHash(directoryLink(kind), 'push'),
    open: (id: string, loadedRows: number) => {
      const from = history.state?.teloaWorkDirectory
      const fromList = !item || from === list
      setWorkbenchHash(
        directoryLink(kind, { ...filters, item: id }),
        item && fromList ? 'replace' : 'push',
        fromList ? { teloaWorkDirectory: list, teloaDirectoryRows: loadedRows } : null,
      )
    },
    close: () => {
      if (item && history.state?.teloaWorkDirectory === list) history.back()
      else setWorkbenchHash(list, 'replace', null)
    },
  }
}
