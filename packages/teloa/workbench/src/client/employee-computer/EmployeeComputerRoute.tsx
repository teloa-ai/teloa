import type { DirectoryEmployeeCard, DisplayPreferences, WorkDirectoryPage } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead } from '../business/read.tsx'
import { useOpenEmployeeDialogue } from '../conversation/EmployeeChatButton.tsx'
import { useWorkbenchColorScheme, workbenchStyle } from '../display/workbench-display.ts'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { EmployeeComputerPage } from './EmployeeComputerPage.tsx'
import { leaveEmployeeComputer } from './employee-computer-navigation.ts'

function navigate(hash: string) {
  const url = new URL(leaveEmployeeComputer(location.href))
  url.search = ''
  url.hash = hash
  location.assign(url.href)
}
export default function EmployeeComputerRoute({
  employeeId,
  owner,
  preferences,
  refreshSession,
}: {
  employeeId: string
  owner: DirectoryOwner
  preferences: DisplayPreferences
  refreshSession: () => void
}) {
  const { locale, t } = useI18n()
  const scheme = useWorkbenchColorScheme(preferences.theme)
  const { revision, refresh } = useWorkChanges(owner, null, refreshSession)
  const dialogue = useOpenEmployeeDialogue(owner.sessionId)
  const validId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(employeeId)
  const query =
    '/api/work/team-directory?' +
    new URLSearchParams({ view: 'employees', employee: employeeId, limit: '1' })
  // Refocusing can start a directory read between pointer-down and pointer-up.
  // Keep the same employee on screen until the result replaces it; a failure clears it.
  const active = useBusinessRead<WorkDirectoryPage<DirectoryEmployeeCard>>(
    validId ? query : null,
    revision,
    true,
  )
  const searchArchived = active.data?.items.length === 0
  const archived = useBusinessRead<WorkDirectoryPage<DirectoryEmployeeCard>>(
    searchArchived ? query + '&state=archived' : null,
    revision,
    true,
  )
  const result = searchArchived ? archived : active
  const card = result.data?.items.find((row) => row.id === employeeId)
  const directory =
    'employees?' +
    new URLSearchParams({
      ...(card ? { team: card.teamId } : {}),
      ...(searchArchived ? { state: 'archived' } : {}),
    })
  const role = card
    ? {
        id: card.id,
        name: card.name,
        duty: card.duties,
        state: card.status,
        avatarKey: card.avatarKey ?? undefined,
        scopes: [card.teamId],
      }
    : undefined
  return (
    <div lang={locale} data-theme={scheme} style={workbenchStyle(scheme, preferences)}>
      <EmployeeComputerPage
        role={role}
        loading={validId && !result.data && !result.error}
        error={result.error ? t('business.records.readError') : undefined}
        retry={refresh}
        canChat={!!card && !card.isExample && !searchArchived}
        back={() => navigate(directory)}
        scopes={card ? { [card.teamId]: card.teamName } : {}}
        openEmployee={(id) => {
          if (card?.id === id)
            navigate(directory + '&' + new URLSearchParams({ employee: id, profile: 'work' }))
        }}
        talk={async (id) =>
          !!card &&
          card.id === id &&
          dialogue.open({ team: card.teamId, employee: id }, 'recent', (conversation) =>
            navigate('conversation=' + encodeURIComponent(conversation)),
          )
        }
      />
    </div>
  )
}
