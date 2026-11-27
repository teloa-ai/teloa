import { useEffect, useState } from 'react'
import type { TaskTabTarget } from './use-task-inspection.ts'

type WorkTab = 'files' | 'overview' | 'task' | 'employee' | 'business'
export type BusinessTabTarget = { team: string; location: string }
interface ConversationPanels {
  conversation: string
  selected: WorkTab
  previous: WorkTab[]
  overview?: boolean
  task?: TaskTabTarget
  employee?: string
  business?: BusinessTabTarget
}

export function useConversationPanels(
  conversation: string | undefined,
  visible: boolean,
  room: boolean,
  open: () => void,
  close: () => void,
) {
  const [saved, setSaved] = useState<ConversationPanels | null>(null)
  const current = visible && saved?.conversation === conversation ? saved : null
  const leavingObject = !!saved && saved.conversation !== conversation && saved.selected !== 'files'
  useEffect(() => {
    if (saved && (!visible || saved.conversation !== conversation)) setSaved(null)
    if (visible && leavingObject) close()
  }, [visible, conversation, saved, leavingObject, close])
  useEffect(() => {
    if (!room && (current?.selected === 'overview' || current?.selected === 'task')) {
      close()
      document.querySelector<HTMLButtonElement>('[data-environment-panel-toggle]')?.focus()
    }
  }, [room, current?.selected, close])
  function select(
    selected: WorkTab,
    patch?: Pick<ConversationPanels, 'employee' | 'task' | 'business' | 'overview'>,
  ) {
    if (!conversation) return
    const previous = current
      ? [current.selected, ...current.previous]
      : visible
        ? ['files' as const]
        : []
    setSaved({
      ...current,
      ...patch,
      conversation,
      selected,
      previous: previous.filter((tab) => tab !== selected),
    })
  }
  function closeTab(tab: 'task' | 'employee' | 'business') {
    if (!current) return
    const next = { ...current, previous: current.previous.filter((prior) => prior !== tab) }
    delete next[tab]
    if (next.selected === tab) {
      const back = next.previous.find((prior) => room || (prior !== 'task' && prior !== 'overview'))
      if (!back) {
        setSaved(null)
        return close()
      }
      next.selected = back
      next.previous = next.previous.filter((prior) => prior !== back)
    }
    setSaved(next)
  }
  return {
    current,
    leavingObject,
    showFiles() {
      if (current && current.selected !== 'files') select('files')
    },
    showOverview() {
      if (!conversation || !room) return
      select('overview', { overview: true })
      open()
    },
    showTask({ id, teamId }: TaskTabTarget) {
      if (room) select('task', { task: { id, teamId }, overview: true })
    },
    closeTask() {
      closeTab('task')
    },
    showEmployee(id: string) {
      if (!conversation) return
      select('employee', { employee: id })
      open()
    },
    closeEmployee() {
      closeTab('employee')
    },
    showBusiness(target: BusinessTabTarget) {
      if (!conversation) return
      select('business', { business: target })
      open()
    },
    closeBusiness() {
      closeTab('business')
    },
  }
}
