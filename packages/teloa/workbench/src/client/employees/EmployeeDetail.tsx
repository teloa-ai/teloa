import type { EmployeeConfiguration } from './EmployeeCapabilities.tsx'
import { EmployeeLifecyclePanel } from './EmployeeLifecyclePanel.tsx'
import { EmployeeProfilePanel } from './EmployeeProfilePanel.tsx'
import { EmployeeResponsibilities } from './EmployeeResponsibilities.tsx'

export function EmployeeDetail({
  context,
  session,
  revision,
  refresh,
  inConversation = false,
}: {
  context: EmployeeConfiguration
  session: string
  revision: number
  refresh: () => void
  inConversation?: boolean
}) {
  const { team, person } = context
  return (
    <>
      <EmployeeProfilePanel
        context={context}
        session={session}
        revision={revision}
        refresh={refresh}
        example={team.isExample}
        editable={!team.isExample && person.status !== 'retired'}
        inConversation={inConversation}
      />
      {!team.isExample && (
        <>
          <EmployeeResponsibilities
            team={team.id}
            employee={person.id}
            revision={revision}
            refresh={refresh}
            inConversation={inConversation}
          />
          <EmployeeLifecyclePanel
            team={team.id}
            employee={person.id}
            revision={revision}
            session={session}
            refresh={refresh}
          />
        </>
      )}
    </>
  )
}
