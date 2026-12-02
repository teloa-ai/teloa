import { useId, useRef, useState } from 'react'
import { Check, Info, Link2, MessageCircle, MoreHorizontal, Pencil, Phone } from 'lucide-react'
import {
  EmployeeDevices,
  EmployeeMailDrawer,
  EmployeeComputerLink,
} from '../employee-computer/EmployeeDevices.tsx'
import { employeeCopy } from '../employee-computer/employee-copy.ts'
import { EmployeeActivity } from './EmployeeActivity.tsx'
import { EmployeeGroupInvite } from './EmployeeGroupInvite.tsx'
import { EmployeeCapabilities, type EmployeeConfiguration } from './EmployeeCapabilities.tsx'
import { useRouteQuery } from '../route-query.ts'
import type { DirectoryEmployeeCard, EmployeeProfile, WorkDirectoryPage } from '@teloa/protocol'
import { EmployeeAvatar } from '../EmployeeAvatar.tsx'
import { StatusLabel } from '../StatusLabel.tsx'
import { writeClipboard } from '../conversation/primitives/clipboard.ts'
import { EmployeeChatButton } from '../conversation/EmployeeChatButton.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useBusinessNavigate } from '../business/route.ts'
import { useI18n } from '../i18n/provider.tsx'
import { RoleProfileDrawer } from './RoleProfileDrawer.tsx'
import { EmployeeProfileEditor } from './EmployeeProfileEditor.tsx'
import { useMousePress } from '../use-mouse-press.ts'
import css from '../TeamPage.module.css'

export function EmployeeProfilePanel({
  context,
  session,
  revision,
  refresh,
  editable,
  example,
  inConversation = false,
}: {
  context: EmployeeConfiguration
  session: string
  revision: number
  refresh: () => void
  editable: boolean
  example: boolean
  inConversation?: boolean
}) {
  const { locale, t } = useI18n(),
    route = useRouteQuery('employees'),
    prefix = useId()
  const team = context.team.id,
    teamName = context.team.name,
    employee = context.person.id
  const navigateBusiness = useBusinessNavigate()
  const tabs = ['work', 'collaboration', 'capabilities', 'log'] as const
  type Tab = (typeof tabs)[number]
  const [chatTab, setChatTab] = useState<Tab>('work')
  const current = inConversation ? chatTab : tabs.find((value) => value === route.get('profile'))
  const open = !!current
  const openProfilePress = useMousePress()
  const deviceMenu = useRef<HTMLDetailsElement>(null)
  const [mail, setMail] = useState(false),
    [editing, setEditing] = useState(false),
    [inviting, setInviting] = useState(false)
  function choose(tab: Tab | null, replace = false) {
    if (inConversation) {
      if (tab) setChatTab(tab)
      return
    }
    const params = new URLSearchParams(route)
    if (tab) params.set('profile', tab)
    else params.delete('profile')
    const next = '#employees?' + params
    if (next === location.hash) return
    if (!replace) {
      location.hash = next
      return
    }
    const oldURL = location.href
    history.replaceState(history.state, '', next)
    window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: location.href }))
  }
  function close() {
    setEditing(false)
    setMail(false)
    setInviting(false)
    choose(null, true)
  }
  const [linkState, setLinkState] = useState<{ href: string; copied: boolean }>()
  const link = new URL(location.pathname, location.origin)
  link.hash = 'employees?' + new URLSearchParams({ team, employee, profile: current ?? 'work' })
  const activeLink = linkState?.href === link.href ? linkState : undefined
  const status = context.person.status
  const editableGroups = editable && !context.team.archivedAt
  const path = '/api/teams/' + team + '/employees/' + employee + '/profile'
  const profile = useBusinessRead<EmployeeProfile>(open ? path : null, revision, true)
  const data =
    profile.data?.employeeId === employee && profile.data.teamId === team ? profile.data : undefined
  const error =
    profile.error ?? (profile.data && !data ? t('sidebarRight.tab.missingTarget') : undefined)
  const deviceIdentity = data
    ? { id: employee, name: data.name, avatarKey: data.avatarKey ?? undefined }
    : undefined
  const directory =
    '/api/work/team-directory?' +
    new URLSearchParams({
      view: 'employees',
      team,
      employee,
      state: context.team.archivedAt ? 'archived' : 'active',
    })
  const card = useBusinessRead<WorkDirectoryPage<DirectoryEmployeeCard>>(
    open ? directory : null,
    revision,
  )
  const today = card.data?.items.find((entry) => entry.id === employee && entry.teamId === team)

  return (
    <>
      {!inConversation && (
        <button type="button" {...openProfilePress} onClick={() => choose('work')}>
          {t('group.grant.openProfile')}
        </button>
      )}
      {open && (
        <RoleProfileDrawer
          embedded={inConversation}
          title={data?.name ?? t('team.profile.title')}
          close={close}
          headerActions={
            <button
              type="button"
              aria-label={t(
                activeLink?.copied ? 'employeeProfile.copied' : 'employeeProfile.copyLink',
              )}
              title={t('employeeProfile.copyLink')}
              onClick={async () => {
                const href = link.href
                setLinkState({ href, copied: await writeClipboard(href) })
              }}
            >
              {activeLink?.copied ? <Check size={17} /> : <Link2 size={17} />}
            </button>
          }
        >
          {data ? (
            <div className={css.homepage}>
              <aside className={css.identityRail} aria-label={t('team.profile.title')}>
                <div className={css.identityHero}>
                  <EmployeeAvatar avatarKey={data.avatarKey ?? undefined} size="xl" />
                  <h2>{data.name}</h2>
                  <div className={css.identityChips}>
                    <span className={css.scopeNames}>
                      <button
                        type="button"
                        onClick={() => {
                          navigateBusiness(new URLSearchParams(), { team })
                        }}
                      >
                        {teamName}
                      </button>
                    </span>
                    <span className={css.identityStatusRow} data-identity-status={status}>
                      <StatusLabel
                        label={t(
                          status === 'active'
                            ? 'team.roster.status.active'
                            : status === 'paused'
                              ? 'team.roster.status.paused'
                              : 'team.roster.status.retired',
                        )}
                        mark={
                          status === 'active'
                            ? 'enabled'
                            : status === 'paused'
                              ? 'paused'
                              : 'retired'
                        }
                        tone={status === 'active' ? 'good' : 'muted'}
                      />
                    </span>
                  </div>
                  <p>{data.duties.split(/[。.!?！？\n]/u)[0]}</p>
                </div>
                <div className={css.identityActions}>
                  {!example && (
                    <EmployeeChatButton
                      session={session}
                      team={team}
                      employee={employee}
                      name={data.name}
                      className={css.primaryPill}
                    >
                      <MessageCircle size={14} aria-hidden />
                      {t(
                        status === 'retired'
                          ? 'team.profile.action.history'
                          : 'employeeProfile.message',
                      )}
                    </EmployeeChatButton>
                  )}
                  <button
                    type="button"
                    className={css.outlinePill}
                    disabled
                    aria-describedby={prefix + '-phone'}
                  >
                    <Phone size={14} aria-hidden />
                    {t('employeeProfile.call')}
                  </button>
                  {deviceIdentity && (
                    <details ref={deviceMenu} className={css.profileMenu}>
                      <summary
                        aria-label={t('employeeProfile.moreActions')}
                        title={t('employeeProfile.moreActions')}
                      >
                        <MoreHorizontal size={16} />
                      </summary>
                      <div role="menu">
                        <EmployeeDevices
                          role={deviceIdentity}
                          variant="menu"
                          openMail={() => {
                            deviceMenu.current?.removeAttribute('open')
                            setMail(true)
                          }}
                        />
                        {editable && (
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
                        )}
                      </div>
                    </details>
                  )}
                </div>
                <p id={prefix + '-phone'} className={css.reasonNote}>
                  <Info size={13} aria-hidden /> {t('employeeProfile.noCall')}
                </p>
                {activeLink && !activeLink.copied && (
                  <input
                    aria-label={t('employeeProfile.copyLink')}
                    value={activeLink.href}
                    readOnly
                    onFocus={(event) => event.currentTarget.select()}
                  />
                )}
                {today && (
                  <div className={css.identityToday}>
                    <small>{t('team.profile.today')}</small>
                    {today.task ? (
                      <a href={'#tasks?' + new URLSearchParams({ item: today.task.id })}>
                        {today.task.title}
                      </a>
                    ) : (
                      <strong>{t('team.roster.idle')}</strong>
                    )}
                  </div>
                )}
                {card.error && <RequestStatus error={card.error} />}
              </aside>
              <section className={css.homepageBody}>
                <nav className={css.tabs} role="tablist" aria-label={t('employeeProfile.tabs')}>
                  {tabs.map((tab, index) => (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      id={prefix + '-tab-' + tab}
                      aria-controls={prefix + '-panel-' + tab}
                      aria-selected={current === tab}
                      tabIndex={current === tab ? 0 : -1}
                      onClick={() => choose(tab, true)}
                      onKeyDown={(event) => {
                        const keys: Record<string, number> = {
                          ArrowRight: (index + 1) % tabs.length,
                          ArrowLeft: (index + tabs.length - 1) % tabs.length,
                          Home: 0,
                          End: tabs.length - 1,
                        }
                        const target = keys[event.key]
                        if (target === undefined) return
                        event.preventDefault()
                        const next = tabs[target]!
                        choose(next, true)
                        document.getElementById(prefix + '-tab-' + next)?.focus()
                      }}
                    >
                      {t(
                        tab === 'work'
                          ? 'employeeProfile.work'
                          : tab === 'collaboration'
                            ? 'employeeProfile.collaboration'
                            : tab === 'capabilities'
                              ? 'employeeProfile.capabilities'
                              : 'employeeProfile.log',
                      )}
                    </button>
                  ))}
                </nav>
                {tabs.map((tab) => (
                  <div
                    key={tab}
                    id={prefix + '-panel-' + tab}
                    role="tabpanel"
                    aria-labelledby={prefix + '-tab-' + tab}
                    hidden={current !== tab}
                  >
                    {current === tab &&
                      (tab === 'capabilities' ? (
                        <EmployeeCapabilities
                          context={context}
                          profile={data}
                          path={path}
                          revision={revision}
                          {...(editable ? { edit: () => setEditing(true) } : {})}
                        />
                      ) : tab === 'log' ? (
                        <div className={css.profileSections}>
                          <EmployeeActivity
                            section="log"
                            path={path}
                            revision={revision}
                            refresh={refresh}
                          />
                        </div>
                      ) : (
                        <div className={css.profileSections}>
                          {(tab === 'work'
                            ? (['running', 'reports', 'tasks'] as const)
                            : (['groups', 'coworkers'] as const)
                          ).map((section) => (
                            <EmployeeActivity
                              key={section}
                              section={section}
                              action={
                                section === 'groups' && editableGroups ? (
                                  <button type="button" onClick={() => setInviting(true)}>
                                    {t('employeeProfile.invite')}
                                  </button>
                                ) : undefined
                              }
                              path={path}
                              revision={revision}
                              refresh={refresh}
                            />
                          ))}
                          {tab === 'work' && deviceIdentity && (
                            <section>
                              <header>
                                <h3>{employeeCopy(locale, 'computer')}</h3>
                              </header>
                              <EmployeeComputerLink role={deviceIdentity} variant="preview" />
                            </section>
                          )}
                          {tab === 'collaboration' && (
                            <section>
                              <header>
                                <h3>{t('team.detail.businessScope')}</h3>
                              </header>
                              <a
                                className={css.profileRow}
                                href={'#business?' + new URLSearchParams({ team })}
                              >
                                {teamName}
                              </a>
                            </section>
                          )}
                        </div>
                      ))}
                  </div>
                ))}
              </section>
            </div>
          ) : (
            <RequestStatus error={error} />
          )}
        </RoleProfileDrawer>
      )}
      {open && mail && deviceIdentity && (
        <EmployeeMailDrawer
          role={deviceIdentity}
          close={() => {
            setMail(false)
            requestAnimationFrame(() => deviceMenu.current?.querySelector('summary')?.focus())
          }}
        />
      )}
      {open && current === 'collaboration' && inviting && editableGroups && (
        <EmployeeGroupInvite
          path={path}
          employee={employee}
          session={session}
          revision={revision}
          refresh={refresh}
          close={() => setInviting(false)}
        />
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
