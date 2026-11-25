import { useLayoutEffect, useRef, useState } from 'react'
import { useMousePress } from '../use-mouse-press.ts'
import type { EmployeeProfile, MaterialVersion, TeamDetail, TeamReadiness } from '@teloa/protocol'
import { versionKey } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { scopedLibraryLink } from '../library/scoped-route.ts'
import { EmployeeProfileHistoryPanel } from './EmployeeProfileHistoryPanel.tsx'
import css from '../TeamPage.module.css'

export interface EmployeeConfiguration {
  team: TeamDetail
  person: TeamDetail['employees'][number]
  ready: TeamReadiness
  accounts: readonly { id: string; name: string; active: boolean }[]
}
type Grant = {
  id: string
  applicationId: string
  accountId: string
  tool: string
  revokedAt: string | null
}
function EmployeeReadings({
  team,
  employee,
  revision,
}: {
  team: string
  employee: string
  revision: number
}) {
  const { t } = useI18n(),
    [before, setBefore] = useState<string | null>(null)
  const params = new URLSearchParams({ asEmployee: employee })
  if (before) params.set('before', before)
  const path = '/api/teams/' + team + '/materials?' + params
  const read = useBusinessRead<{ items: MaterialVersion[]; next: string | null }>(path, revision)
  const press = useRef<{ path: string; documentId: string; version: number } | null>(null)
  const mouse = useMousePress()
  // During a rights check retain only the native link already pressed, without its title.
  const held = !read.error && press.current?.path === path ? press.current : null
  const items = read.data?.items ?? (held ? [held] : [])
  useLayoutEffect(() => {
    const active = press.current
    if (
      active &&
      (active.path !== path ||
        read.error ||
        (read.data &&
          !read.data.items.some(
            (item) => item.documentId === active.documentId && item.version === active.version,
          )))
    )
      press.current = null
  }, [path, read.data, read.error])
  return (
    <>
      {items.map((item) => (
        <a
          className={css.profileRow}
          key={item.documentId + '/' + item.version}
          href={scopedLibraryLink(team, employee, item)}
          tabIndex={read.data ? undefined : -1}
          aria-hidden={!read.data || undefined}
          {...mouse}
          onPointerDown={(event) => {
            mouse.onPointerDown(event)
            if (read.data && event.pointerType === 'mouse' && event.isPrimary && event.button === 0)
              press.current = { path, documentId: item.documentId, version: item.version }
          }}
          onLostPointerCapture={() => {
            mouse.onLostPointerCapture()
            press.current = null
          }}
          onPointerCancel={() => {
            press.current = null
          }}
          onClick={() => {
            press.current = null
          }}
        >
          {'title' in item
            ? item.title + ' · ' + t('material.version') + ' ' + item.version
            : t('library.loading')}
        </a>
      ))}
      {read.data ? (
        <>
          {!read.data.items.length && <p>{t('employeeProfile.noMaterials')}</p>}
          {read.data.next && (
            <button type="button" onClick={() => setBefore(read.data!.next)}>
              {t('task.directory.more')}
            </button>
          )}
          {before && (
            <button type="button" onClick={() => setBefore(null)}>
              {t('employeeProfile.latest')}
            </button>
          )}
        </>
      ) : (
        <RequestStatus error={read.error} />
      )}
      <a href={scopedLibraryLink(team, employee)}>{t('material.employeeAccess')}</a>
    </>
  )
}
export function EmployeeCapabilities({
  context,
  profile,
  path,
  revision,
  edit,
}: {
  context: EmployeeConfiguration
  profile: EmployeeProfile
  path: string
  revision: number
  edit?: () => void
}) {
  const { t } = useI18n()
  const { team, person, ready, accounts } = context
  const resource = team.resources.find((r) => r.id === person.resourceId)?.resource
  const skillRefs = new Set(
    resource?.dependencies
      .filter((d) => d.resource.kind === 'skill')
      .map((d) => versionKey(d.resource)),
  )
  const skills = team.resources.filter((r) => skillRefs.has(versionKey(r.resource)))
  const prepared = ready.resources.find((r) => r.id === person.resourceId)
  const model = accounts.find(
    (a) => a.id === (prepared?.bindings.model ?? prepared?.inheritedModelId),
  )
  const account = accounts.find((a) => a.id === prepared?.bindings.account)
  const grants = useBusinessRead<{ grants: Grant[] }>(
    team.isExample ? null : '/api/teams/' + team.id + '/employees/' + person.id + '/grants',
    revision,
  )
  const active = grants.data?.grants.filter((g) => !g.revokedAt)
  return (
    <div className={css.profileSections}>
      <section>
        <header>
          <h3>{t('employeeProfile.how')}</h3>
          {edit && (
            <button type="button" onClick={edit}>
              {t('employeeProfile.editProfile')}
            </button>
          )}
        </header>
        <p>{profile.duties}</p>
        <dl className={css.facts}>
          <dt>{t('employeeProfile.scope')}</dt>
          <dd>{profile.scope}</dd>
        </dl>
        <details>
          <summary>{t('employeeProfile.template')}</summary>
          {profile.template.title} · {profile.template.version}
        </details>
      </section>
      <section>
        <header>
          <h3>{t('employeeProfile.tools')}</h3>
        </header>
        {skills.map((skill) => (
          <a
            key={skill.id}
            className={css.profileRow}
            href={'#employees?' + new URLSearchParams({ team: team.id, resource: skill.id })}
          >
            {skill.resource.title}
          </a>
        ))}
        {team.isExample ? (
          <p>{t('example.label')}</p>
        ) : !active ? (
          <RequestStatus error={grants.error} />
        ) : active.length ? (
          <ul>
            {active.map((g) => (
              <li key={g.id}>
                {team.resources.find((r) => r.id === g.applicationId)?.resource.title} · {g.tool} ·{' '}
                {accounts.find((a) => a.id === g.accountId)?.name}
              </li>
            ))}
          </ul>
        ) : (
          <p className={css.muted}>{t('employeeProfile.noGrants')}</p>
        )}
      </section>
      <section>
        <header>
          <h3>{t('employeeProfile.materials')}</h3>
        </header>
        {!team.isExample && person.status === 'active' ? (
          <EmployeeReadings team={team.id} employee={person.id} revision={revision} />
        ) : (
          <p>
            {t(
              team.isExample
                ? 'example.label'
                : person.status === 'paused'
                  ? 'team.roster.status.paused'
                  : 'team.roster.status.retired',
            )}
          </p>
        )}
      </section>
      <section>
        <header>
          <h3>{t('employeeProfile.limits')}</h3>
        </header>
        <dl className={css.facts}>
          <dt>{t('team.detail.formalApproval')}</dt>
          <dd>{t('team.detail.formalApprovalDesc')}</dd>
          <dt>{t('team.detail.toolsConnections')}</dt>
          <dd>{t('team.detail.toolsConnectionsDesc')}</dd>
        </dl>
      </section>
      <section>
        <header>
          <h3>{t('employeeProfile.activity')}</h3>
        </header>
        <dl className={css.facts}>
          <dt>{t('team.detail.actualState')}</dt>
          <dd>
            {t(
              person.status === 'active'
                ? 'team.roster.status.active'
                : person.status === 'paused'
                  ? 'team.roster.status.paused'
                  : 'team.roster.status.retired',
            )}
          </dd>
          <dt>{t('team.detail.executionPlane')}</dt>
          <dd>
            {team.name} · {t(ready.online ? 'nodePair.online' : 'employeeProfile.offline')}
          </dd>
          {model && (
            <>
              <dt>{t('workspaceModel.title')}</dt>
              <dd>{model.name}</dd>
            </>
          )}
          {account && (
            <>
              <dt>{t('employeeProfile.account')}</dt>
              <dd>{account.name}</dd>
            </>
          )}
        </dl>
      </section>
      <section>
        <p>
          {t('employeeProfile.edition')} {profile.revision}
        </p>
        <EmployeeProfileHistoryPanel path={path} revision={revision} />
      </section>
    </div>
  )
}
