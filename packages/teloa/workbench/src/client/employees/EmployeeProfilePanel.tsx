import { useState } from 'react'
import { MoreHorizontal, Pencil } from 'lucide-react'
import { EmployeeProfileHistoryPanel } from './EmployeeProfileHistoryPanel.tsx'
import type { EmployeeProfile } from '@teloa/protocol'
import { EmployeeAvatar } from '../EmployeeAvatar.tsx'
import { EmployeeChatButton } from '../conversation/EmployeeChatButton.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { RoleProfileDrawer } from './RoleProfileDrawer.tsx'
import { EmployeeProfileEditor } from './EmployeeProfileEditor.tsx'
import css from '../TeamPage.module.css'

export function EmployeeProfilePanel({
  employee,
  team,
  teamName,
  session,
  revision,
  refresh,
  editable,
  example,
}: {
  employee: string
  team: string
  teamName: string
  session: string
  revision: number
  refresh: () => void
  editable: boolean
  example: boolean
}) {
  const { t } = useI18n(),
    [open, setOpen] = useState(false),
    [editing, setEditing] = useState(false)
  const path = '/api/teams/' + team + '/employees/' + employee + '/profile'
  const { data, error } = useBusinessRead<EmployeeProfile>(open ? path : null, revision, true)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        {t('group.grant.openProfile')}
      </button>
      {open && (
        <RoleProfileDrawer
          title={data?.name ?? t('team.profile.title')}
          close={() => {
            setEditing(false)
            setOpen(false)
          }}
        >
          {data ? (
            <div className={css.homepage}>
              <aside className={css.identityRail} aria-label={t('team.profile.title')}>
                <div className={css.identityHero}>
                  <EmployeeAvatar avatarKey={data.avatarKey ?? undefined} size="xl" />
                  <h2>{data.name}</h2>
                  <p>{teamName}</p>
                </div>
                <div className={css.identityActions}>
                  {!example && (
                    <EmployeeChatButton
                      session={session}
                      team={team}
                      employee={employee}
                      name={data.name}
                    />
                  )}
                  {editable && (
                    <details className={css.profileMenu}>
                      <summary
                        aria-label={t('employeeProfile.moreActions')}
                        title={t('employeeProfile.moreActions')}
                      >
                        <MoreHorizontal size={16} />
                      </summary>
                      <div role="menu">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.currentTarget.closest('details')?.removeAttribute('open')
                            setEditing(true)
                          }}
                        >
                          <Pencil size={14} aria-hidden />
                          {t('employeeProfile.editProfile')}
                        </button>
                      </div>
                    </details>
                  )}
                </div>
              </aside>
              <section className={css.profilePanelBody}>
                <h3>{t('team.form.mission')}</h3>
                <p>{data.duties}</p>
                <h3>{t('employeeProfile.scope')}</h3>
                <p>{data.scope}</p>
                <dl className={css.facts}>
                  <dt>{t('employeeProfile.template')}</dt>
                  <dd>
                    {data.template.title} · {data.template.version}
                  </dd>
                  <dt>{t('employeeProfile.edition')}</dt>
                  <dd>{data.revision}</dd>
                </dl>
                <EmployeeProfileHistoryPanel path={path} revision={revision} />
              </section>
            </div>
          ) : (
            <RequestStatus error={error} />
          )}
        </RoleProfileDrawer>
      )}
      {open && editing && data && editable && (
        <EmployeeProfileEditor
          profile={data}
          path={path}
          session={session}
          close={() => setEditing(false)}
          refresh={refresh}
        />
      )}
    </>
  )
}
