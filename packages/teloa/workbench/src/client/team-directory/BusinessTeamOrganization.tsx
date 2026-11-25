import { lazy, Suspense, useState } from 'react'
import { RefreshCw, Settings2 } from 'lucide-react'
import type { TeamResponsibility } from '@teloa/protocol'
import { EmployeeAvatar } from '../EmployeeAvatar.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { openRoster } from './EmployeeRoster.tsx'
import css from '../business/BusinessWorkspace.module.css'

const BusinessResponsibility = lazy(() => import('../business/BusinessResponsibility.tsx'))

export function BusinessTeamOrganization({
  team,
  scope,
  revision,
  editing,
  edit,
}: {
  team: string
  scope: string
  revision: number
  editing: boolean
  edit: (open: boolean) => void
}) {
  const { t } = useI18n(),
    [attempt, refresh] = useState(0)
  const { data, error } = useBusinessRead<TeamResponsibility>(
    '/api/teams/' + team + '/responsibility',
    revision + attempt,
    true,
  )
  const lead = data?.members.find((m) => m.id === data.current.employee?.id)
  return (
    <>
      <span className={css.coordinatorSummary} data-team-coordinator={team}>
        {error && (
          <ToolbarIconButton
            label={t('common.retry')}
            icon={RefreshCw}
            onClick={() => refresh((n) => n + 1)}
          />
        )}
        {lead && (
          <>
            <span className={css.mutedLabel}>
              {t('teamConfiguration.responsibility.coordinator')}
            </span>
            <button
              type="button"
              className={css.coordinatorIdentity}
              onClick={() => openRoster(team, lead.id)}
            >
              <EmployeeAvatar avatarKey={lead.avatarKey ?? undefined} size="sm" />
              <strong>{lead.name}</strong>
              {lead.status !== 'active' && (
                <small>{t('business.responsibility.unavailable')}</small>
              )}
            </button>
          </>
        )}
        {data && (
          <ToolbarIconButton
            label={t('teamConfiguration.responsibility.configure')}
            icon={Settings2}
            onClick={() => edit(true)}
          />
        )}
      </span>
      {editing && (
        <Suspense fallback={<RequestStatus />}>
          <BusinessResponsibility
            team={team}
            scope={scope}
            revision={revision}
            close={() => {
              edit(false)
              refresh((n) => n + 1)
            }}
          />
        </Suspense>
      )}
    </>
  )
}
