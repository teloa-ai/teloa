import { useCallback, useEffect, useSyncExternalStore } from 'react'
import {
  workspaceSearchTabs,
  type WorkspaceSearchTab,
  type WorkspaceSearchObject,
} from '@teloa/protocol'
import type { WorkbenchView } from '../navigation.ts'
import { readDraft, saveDraft } from '../conversation/drafts.ts'
import { scopedLibraryLink } from '../library/scoped-route.ts'

type Marker = { scope: string; id: string }
type Position = {
  locale: string
  query: string
  category: WorkspaceSearchTab
  pages: string[]
  selected: string
  top: number
}
const changed = 'teloa-workspace-search'
function listen(callback: () => void) {
  for (const event of ['popstate', 'hashchange', changed]) window.addEventListener(event, callback)
  return () => {
    for (const event of ['popstate', 'hashchange', changed])
      window.removeEventListener(event, callback)
  }
}
/** History holds an opaque entry ID. Its private search term belongs to the signed-in tab. */
export function useSearchNavigation(scope: string | undefined, view: WorkbenchView) {
  const id = useSyncExternalStore(listen, () => {
    const entry = history.state?.teloaWorkspaceSearch as Marker | undefined
    return scope && entry?.scope === scope && typeof entry.id === 'string' ? entry.id : ''
  })
  const show = useCallback(() => {
    if (!scope || history.state?.teloaWorkspaceSearch?.scope === scope) return
    history.pushState(
      { ...history.state, teloaWorkspaceSearch: { scope, id: crypto.randomUUID(), view } },
      '',
    )
    window.dispatchEvent(new Event(changed))
  }, [scope, view])
  useEffect(() => {
    if (!scope) return
    const keydown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== 'k'
      )
        return
      if (
        document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]') ||
        (event.target instanceof Element &&
          event.target.closest(
            'input,textarea,select,[contenteditable]:not([contenteditable="false"]),.xterm',
          ))
      )
        return
      event.preventDefault()
      show()
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [scope, show])
  const close = () => {
    if (id) history.back()
  }
  function visit(target: string) {
    if (!id) return
    const previous = location.href
    history.pushState(null, '', target)
    window.dispatchEvent(
      new HashChangeEvent('hashchange', { oldURL: previous, newURL: location.href }),
    )
  }
  return { id, show, close, visit }
}
export function readPosition(scope: string, id: string, locale: string): Position {
  try {
    const value = JSON.parse(
      readDraft(scope, id, 'workspace-search') || readDraft(scope, 'recent', 'workspace-search'),
    )
    if (
      value &&
      typeof value.query === 'string' &&
      workspaceSearchTabs.includes(value.category) &&
      Array.isArray(value.pages) &&
      value.pages.every((v: unknown) => typeof v === 'string') &&
      typeof value.selected === 'string' &&
      Number.isFinite(value.top)
    )
      return value.locale === locale
        ? value
        : { query: value.query, category: value.category, locale, pages: [], selected: '', top: 0 }
  } catch {
    /* A new search or unavailable tab storage starts at the first result. */
  }
  return { locale, query: '', category: 'all', pages: [], selected: '', top: 0 }
}
export function savePosition(scope: string, id: string, position: Position) {
  const value = JSON.stringify(position)
  saveDraft(scope, id, 'workspace-search', value)
  saveDraft(scope, 'recent', 'workspace-search', value)
}
export function resultLink(row: WorkspaceSearchObject): string {
  switch (row.kind) {
    case 'conversation':
      return '#conversation=' + encodeURIComponent(row.id)
    case 'group':
      return '#groups?' + new URLSearchParams({ group: row.id })
    case 'task':
    case 'plan':
      return (
        '#' +
        (row.kind === 'task' ? 'tasks' : 'plans') +
        '?' +
        new URLSearchParams({ item: row.id })
      )
    case 'role':
    case 'capability':
      return (
        '#employees?' +
        new URLSearchParams({
          team: row.teamId!,
          [row.kind === 'role' ? 'employee' : 'application']: row.id,
        })
      )
    case 'business':
      return '#business?' + new URLSearchParams({ team: row.id })
    case 'knowledge':
      return row.teamId
        ? scopedLibraryLink(row.teamId, null, { documentId: row.id, version: Number(row.version) })
        : '#materials?' + new URLSearchParams({ id: row.id, version: row.version! })
    case 'market':
      return (
        '#market?' +
        new URLSearchParams(
          row.variant === 'package'
            ? { package: row.id, source: row.source!, version: row.version! }
            : { publication: row.id, version: row.version! },
        )
      )
  }
}
