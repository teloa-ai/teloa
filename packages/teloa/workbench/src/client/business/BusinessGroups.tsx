import { useState } from 'react'
import { Plus, Users } from 'lucide-react'
import type { TeamGroupDirectory } from '@teloa/protocol'
import { GroupSettings } from '../groups/GroupSettings.tsx'
import { groupLink } from '../groups/route.ts'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from './read.tsx'
import css from './BusinessWorkspace.module.css'

/** Group table from the original BusinessWorkspace. Membership determines which teams see a row. */
export default function BusinessGroups({
  team,
  name,
  archived,
  scope,
  revision,
}: {
  team: string
  name: string
  archived: boolean
  scope: string
  revision: number
}) {
  const { t, number, dateTime } = useI18n()
  const [creating, setCreating] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const read = useBusinessRead<TeamGroupDirectory>(
    '/api/groups?team=' + encodeURIComponent(team),
    revision + attempt,
    true,
  )
  const groups = read.data?.teamId === team ? read.data.groups : undefined
  const error =
    read.error ?? (read.data && !groups ? t('sidebarRight.tab.missingTarget') : undefined)
  return (
    <section
      className={css.panel + ' ' + css.plain}
      aria-label={t('project.groups')}
      data-team-groups={team}
    >
      <header>
        <h2>
          {groups
            ? t('roleRelation.groups', { count: number(groups.length) })
            : t('project.groups')}
        </h2>
        {!archived && (
          <button type="button" className={css.primarySmall} onClick={() => setCreating(true)}>
            <Plus size={14} aria-hidden />
            {t('business.groups.create')}
          </button>
        )}
      </header>
      {!groups ? (
        <RequestStatus error={error} retry={() => setAttempt((n) => n + 1)} />
      ) : groups.length ? (
        <div className={css.groupTable}>
          <div className={css.groupTableHead} aria-hidden="true">
            <span>{t('collaboration.directory.group')}</span>
            <span>{t('business.groups.lastMessage')}</span>
            <span>{t('collaboration.form.tab.members')}</span>
            <span />
          </div>
          {groups.map((group) => (
            <button
              type="button"
              key={group.id}
              data-team-group={group.id}
              className={css.groupRow}
              onClick={() => {
                location.hash = groupLink(group.id)
              }}
            >
              <span className={css.groupIcon}>
                <Users size={16} aria-hidden />
              </span>
              <span className={css.groupName}>
                <strong>{group.name}</strong>
                <small>{group.announcement || group.purpose || name}</small>
              </span>
              <span className={css.groupTime}>
                {group.lastMessageAt ? (
                  <time dateTime={group.lastMessageAt}>
                    {dateTime(group.lastMessageAt, {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </time>
                ) : (
                  '—'
                )}
              </span>
              <span>{t('business.groups.memberCount', { count: number(group.memberCount) })}</span>
              <span className={css.groupOpen} aria-hidden="true">
                {t('workspaceSearch.open')}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className={css.empty}>
          <Users size={22} aria-hidden />
          <strong>{t('workDirectory.empty.groupTitle')}</strong>
        </div>
      )}
      {creating && !archived && (
        <GroupSettings
          group={null}
          initialMembers={false}
          scope={scope}
          revision={revision}
          close={() => setCreating(false)}
          saved={(id) => {
            setCreating(false)
            location.hash = groupLink(id)
          }}
        />
      )}
    </section>
  )
}
