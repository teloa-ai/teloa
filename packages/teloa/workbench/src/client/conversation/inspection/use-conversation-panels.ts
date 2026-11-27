import { useEffect, useState } from 'react'
import type { TaskTabTarget } from './use-task-inspection.ts'

type WorkTab = 'files' | 'overview' | 'task' | 'employee'
interface ConversationPanels {
  conversation: string
  selected: WorkTab
  overview?: boolean
  task?: TaskTabTarget
  employee?: { id: string; back: Exclude<WorkTab, 'employee'> | 'closed' }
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
  return {
    current,
    leavingObject,
    showFiles() {
      if (current && current.selected !== 'files') setSaved({ ...current, selected: 'files' })
    },
    showOverview() {
      if (!conversation || !room) return
      setSaved({ ...current, conversation, selected: 'overview', overview: true })
      open()
    },
    showTask({ id, teamId }: TaskTabTarget) {
      if (conversation && room)
        setSaved({
          ...current,
          conversation,
          selected: 'task',
          task: { id, teamId },
          overview: true,
        })
    },
    closeTask() {
      if (!current) return
      const other = { ...current }
      delete other.task
      if (other.selected === 'task') other.selected = 'overview'
      setSaved(other)
    },
    showEmployee(id: string) {
      if (!conversation || current?.selected === 'employee') return
      setSaved({
        ...current,
        conversation,
        selected: 'employee',
        employee: { id, back: visible ? (current?.selected ?? 'files') : 'closed' },
      })
      open()
    },
    closeEmployee() {
      if (!current?.employee) return
      const { employee, ...other } = current
      if (current.selected !== 'employee') return setSaved(other)
      const previous = employee.back
      if (previous === 'closed' || (!room && previous !== 'files')) {
        setSaved(null)
        close()
      } else {
        setSaved({ ...other, selected: previous === 'task' && !other.task ? 'overview' : previous })
      }
    },
  }
}
