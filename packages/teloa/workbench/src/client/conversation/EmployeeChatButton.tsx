import type { ReactNode } from 'react'
import { useI18n } from '../i18n/provider.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'

interface EmployeeTarget {
  team: string
  employee: string
  project?: string | null
}

export const employeeDialoguePath = (team: string, employee: string) =>
  '/api/teams/' +
  encodeURIComponent(team) +
  '/employees/' +
  encodeURIComponent(employee) +
  '/dialogues'

export function useOpenEmployeeDialogue(session: string) {
  const write = useWorkbenchWrite(session, 'employee-dialogue')
  async function open(
    { team, employee, project }: EmployeeTarget,
    mode: 'recent' | 'new',
    visit = (id: string) => {
      location.hash = 'conversation=' + id
    },
  ) {
    const result = await write.send<{ id: string }>(employeeDialoguePath(team, employee), {
      mode,
      ...(project ? { projectId: project } : {}),
    })
    if (result) visit(result.id)
    return !!result
  }
  return { open, busy: write.busy, error: write.error }
}

export function EmployeeChatButton({
  session,
  name,
  className,
  children,
  ...target
}: EmployeeTarget & {
  session: string
  name: string
  className?: string | undefined
  children?: ReactNode
}) {
  const { t } = useI18n()
  const dialogue = useOpenEmployeeDialogue(session)
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={t('conversationDirectory.employeeTitle', { name })}
        disabled={dialogue.busy}
        onClick={() => void dialogue.open(target, 'recent')}
      >
        {children ?? t('conversationDirectory.employeeTitle', { name })}
      </button>
      {dialogue.error && <span role="alert">{t('employeeDialogue.unavailable')}</span>}
    </>
  )
}
