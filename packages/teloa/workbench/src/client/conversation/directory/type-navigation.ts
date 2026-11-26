import { setWorkbenchHash } from '../../route-query.ts'

export type DirectoryType = 'assistant' | 'employee' | 'group'
type DirectoryVisit = {
  session: string
  conversation: string | null
  type: DirectoryType
  keyboard: boolean
}
export function directoryVisit(session: string | undefined): DirectoryVisit | undefined {
  const visit = history.state?.teloaDirectoryType as DirectoryVisit | undefined
  if (
    !session ||
    visit?.session !== session ||
    !['assistant', 'employee', 'group'].includes(visit.type)
  )
    return
  if (visit.conversation !== null && !/^[0-9a-f-]{36}$/i.test(visit.conversation)) return
  return visit
}
export function rememberDirectoryType(visit: DirectoryVisit) {
  history.replaceState({ ...history.state, teloaDirectoryType: visit }, '')
}
export function visitDirectoryType(visit: DirectoryVisit) {
  const target =
    visit.type === 'group'
      ? '#groups'
      : visit.conversation
        ? '#conversation=' + visit.conversation
        : '#conversations'
  setWorkbenchHash(target, 'push', { teloaDirectoryType: visit })
}
