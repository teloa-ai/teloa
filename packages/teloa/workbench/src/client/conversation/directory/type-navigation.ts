import { useSyncExternalStore } from 'react'

export type DirectoryType = 'assistant' | 'employee' | 'group'
type DirectoryVisit = { session: string; type: DirectoryType; keyboard: boolean }

export function directoryVisit(session: string | undefined): DirectoryVisit | undefined {
  const visit = history.state?.teloaDirectoryType as DirectoryVisit | undefined
  if (
    session &&
    visit?.session === session &&
    ['assistant', 'employee', 'group'].includes(visit.type)
  )
    return visit
}

const change = 'teloa:directory-type'
function subscribe(update: () => void) {
  window.addEventListener(change, update)
  window.addEventListener('hashchange', update)
  window.addEventListener('popstate', update)
  return () => {
    window.removeEventListener(change, update)
    window.removeEventListener('hashchange', update)
    window.removeEventListener('popstate', update)
  }
}

/** Browsing the directory belongs to the current history entry, including a linked message. */
export function useDirectoryType(session: string, fallback: DirectoryType) {
  const kind = useSyncExternalStore(subscribe, () => directoryVisit(session)?.type ?? fallback)
  function choose(type: DirectoryType, keyboard: boolean) {
    history.replaceState({ ...history.state, teloaDirectoryType: { session, type, keyboard } }, '')
    window.dispatchEvent(new Event(change))
  }
  return { kind, choose }
}
