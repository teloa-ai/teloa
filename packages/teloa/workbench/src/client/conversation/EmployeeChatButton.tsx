import { useI18n } from '../i18n/provider.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'

interface EmployeeTarget {
  team: string
  employee: string
  project?: string | null
}

export function useOpenEmployeeDialogue(session: string) {
  const write = useWorkbenchWrite(session, 'employee-dialogue')
  async function open({ team, employee, project }: EmployeeTarget, mode: 'recent' | 'new') {
    const result = await write.send<{ id: string }>(
      '/api/teams/' +
        encodeURIComponent(team) +
        '/employees/' +
        encodeURIComponent(employee) +
        '/dialogues',
      { mode, ...(project ? { projectId: project } : {}) },
    )
    if (result) location.hash = 'conversation=' + result.id
  }
  return { open, busy: write.busy, error: write.error }
}

export function EmployeeChatButton({
  session,
  name,
  ...target
}: EmployeeTarget & { session: string; name: string }) {
  const { t } = useI18n()
  const dialogue = useOpenEmployeeDialogue(session)
  return (
    <>
      <button
        type="button"
        disabled={dialogue.busy}
        onClick={() => void dialogue.open(target, 'recent')}
      >
        {t('conversationDirectory.employeeTitle', { name })}
      </button>
      {dialogue.error && <span role="alert">{t('employeeDialogue.unavailable')}</span>}
    </>
  )
}
