import { useState } from 'react'
import type { DialogueEmployee, TeamDetail, TeamReadiness } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../../business/read.tsx'
import { EmployeeDetail } from '../../employees/EmployeeDetail.tsx'
import type { EmployeeConfiguration } from '../../employees/EmployeeCapabilities.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { SidebarRightTabBody } from './SidebarRightTabBody.tsx'

export default function EmployeeInspection({
  employee,
  session,
  revision,
}: {
  employee: DialogueEmployee
  session: string
  revision: number
}) {
  const { t } = useI18n()
  const [attempt, setAttempt] = useState(0)
  const refresh = () => setAttempt((n) => n + 1)
  const version = revision + attempt
  const path = '/api/teams/' + employee.teamId
  const team = useBusinessRead<TeamDetail>(path, version, true)
  const ready = useBusinessRead<TeamReadiness>(path + '/readiness', version, true)
  const accounts = useBusinessRead<{ accounts: EmployeeConfiguration['accounts'] }>(
    path + '/accounts',
    version,
    true,
  )
  const person =
    team.data?.id === employee.teamId
      ? team.data.employees?.find((member) => member.id === employee.id)
      : undefined
  if (team.error || ready.error || accounts.error || (team.data && !person))
    return (
      <p role="alert">
        {t('sidebarRight.tab.missingTarget')}{' '}
        <button type="button" onClick={refresh}>
          {t('common.retry')}
        </button>
      </p>
    )
  if (!team.data || !person || !ready.data || !accounts.data) return <RequestStatus />
  const context = { team: team.data, person, ready: ready.data, accounts: accounts.data.accounts }
  return (
    <SidebarRightTabBody
      target={person.id}
      hasEvidence={false}
      render={() => (
        <>
          <EmployeeDetail
            context={context}
            session={session}
            revision={version}
            refresh={refresh}
            inConversation
          />
        </>
      )}
    />
  )
}
