import type { TaskSkillDirectory } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import css from './TaskSkillFacts.module.css'

export function TaskSkillFacts({
  team,
  task,
  revision,
}: {
  team: string
  task: string
  revision: number
}) {
  const { t } = useI18n()
  const { data, error } = useBusinessRead<TaskSkillDirectory>(
    '/api/teams/' + team + '/assignments/' + task + '/skills',
    revision,
    true,
  )
  if (error) return <RequestStatus error={error} />
  if (!data || (!data.items.length && !data.unavailable.length)) return null
  return (
    <dl className={css.facts} aria-label={t('task.detail.skills')}>
      <div className={css.fact}>
        <dt>{t('task.detail.skills')}</dt>
        <dd>
          {data.items.map((skill) => (
            <a
              key={skill.resourceId}
              href={'#employees?' + new URLSearchParams({ team, resource: skill.resourceId })}
              title={skill.source + '/' + skill.key + '@' + skill.version}
            >
              {skill.title} · {skill.version}
            </a>
          ))}
          {data.unavailable.map((skill) => (
            <span key={skill.source + '/' + skill.key + '@' + skill.version}>
              {skill.title} · {skill.version} ·{' '}
              {t(
                skill.reason === 'skill_directory_unbound'
                  ? 'task.skill.directoryRequired'
                  : skill.reason === 'skill_program_unavailable'
                    ? 'task.skill.programPending'
                    : 'task.skill.versionMissing',
              )}
            </span>
          ))}
          {data.needsNodeUpdate && <span>{t('task.skill.updateNode')}</span>}
        </dd>
      </div>
    </dl>
  )
}
