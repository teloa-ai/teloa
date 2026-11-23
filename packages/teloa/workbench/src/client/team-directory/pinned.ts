import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { withBrowserPreferenceWrite } from '../browser-preference-lock.ts'

export type PinnedTeamPage = {
  team: string
  section: 'overview' | 'data' | 'dashboards' | 'employees'
  board?: string
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const sections = new Set(['overview', 'data', 'dashboards', 'employees'])
const changed = 'teloa-team-shortcuts-changed'
export const pinLimit = 8
export function pinKey(target: PinnedTeamPage) {
  return JSON.stringify([target.team, target.section, target.board ?? null])
}
export function pinnedLink(target: PinnedTeamPage) {
  const params = new URLSearchParams({ team: target.team })
  if (target.section === 'employees') return '#employees?' + params
  if (target.section !== 'overview') params.set('section', target.section)
  if (target.board) params.set('board', target.board)
  return '#business?' + params
}
function read(raw: string | null): PinnedTeamPage[] {
  let data: unknown
  try {
    data = JSON.parse(raw ?? '[]')
  } catch {
    return []
  }
  const unique = new Map<string, PinnedTeamPage>()
  if (!Array.isArray(data)) return []
  for (const item of data) {
    if (
      !item ||
      typeof item.team !== 'string' ||
      !uuid.test(item.team) ||
      !sections.has(item.section)
    )
      continue
    const page: PinnedTeamPage = { team: item.team, section: item.section }
    if (item.board !== undefined) {
      if (item.section !== 'dashboards' || typeof item.board !== 'string' || !uuid.test(item.board))
        continue
      page.board = item.board
    }
    unique.set(pinKey(page), page)
    if (unique.size === pinLimit) break
  }
  return [...unique.values()]
}
function subscribe(listen: () => void) {
  window.addEventListener('storage', listen)
  window.addEventListener(changed, listen)
  return () => {
    window.removeEventListener('storage', listen)
    window.removeEventListener(changed, listen)
  }
}
export function useTeamPins(owner: DirectoryOwner) {
  const key = 'teloa:team-pages:' + owner.userId + ':' + owner.workspace.id
  const raw = useSyncExternalStore(subscribe, () => {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  })
  const items = useMemo(() => read(raw), [raw])
  const set = useCallback(
    async (target: PinnedTeamPage, want: boolean) => {
      return withBrowserPreferenceWrite(window, key, 'teloa-team-page-writes', async () => {
        const current = read(localStorage.getItem(key)),
          id = pinKey(target)
        const exists = current.some((item) => pinKey(item) === id)
        if (want === exists) return 'saved' as const
        if (want && current.length === pinLimit) return 'full' as const
        const items = want ? [...current, target] : current.filter((item) => pinKey(item) !== id)
        localStorage.setItem(key, JSON.stringify(items))
        window.dispatchEvent(new Event(changed))
        return 'saved' as const
      })
    },
    [key],
  )
  return { items, set }
}
