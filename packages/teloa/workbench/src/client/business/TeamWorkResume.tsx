import { useState } from 'react'
import type { TeamResumePreview } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from './read.tsx'
import { useBusinessNavigate, useBusinessLocation } from './route.ts'
import css from './TeamConfigurationHistory.module.css'

export function TeamWorkResume({ team, revision }: { team: string; revision: number }) {
  const navigate = useBusinessNavigate()
  const { t, dateTime, number } = useI18n()
  const route = useBusinessLocation()
  const [attempt, refresh] = useState(0)
  const [shown, setShown] = useState(20)
  const { data, error } = useBusinessRead<TeamResumePreview>(
    attempt ? '/api/teams/' + team + '/lifecycle/resume-preview' : null,
    attempt,
  )
  const current = data?.teamId === team && data.lifecycleRevision === revision ? data : undefined
  return (
    <details
      className={css.panel}
      data-team-resume={team}
      onToggle={(event) => {
        if (!event.currentTarget.open) {
          refresh(0)
          setShown(20)
        }
      }}
    >
      <summary>{t('teamWork.resume.title')}</summary>
      <p>{t('teamWork.resume.note')}</p>
      <button
        type="button"
        onClick={() =>
          navigate(route, {
            team,
            history: 'configuration',
            configurationEntry: null,
            teamSetting: null,
          })
        }
      >
        {t('teamConfiguration.title')}
      </button>
      <button
        type="button"
        disabled={attempt > 0 && !data && !error}
        onClick={() => {
          refresh((value) => value + 1)
          setShown(20)
        }}
      >
        {t('teamWork.resume.check')}
      </button>
      {attempt > 0 && !current && (
        <RequestStatus error={error || (data ? t('error.conflict') : undefined)} />
      )}
      {current && (
        <>
          <p>
            <time dateTime={current.checkedAt}>
              {dateTime(current.checkedAt, { dateStyle: 'short', timeStyle: 'medium' })}
            </time>
          </p>
          <p>
            {t('business.team.enabledCounts', {
              employees: number(current.employees.active),
              plans: number(current.plans.enabled),
            })}
          </p>
          <p>
            {t('teamWork.resume.paused', {
              employees: number(current.employees.paused),
              plans: number(current.plans.paused),
            })}
          </p>
          <p>
            {t('business.team.collectionCounts', {
              platform: number(current.schedules.platform),
              node: number(current.schedules.node),
              disabled: number(current.schedules.disabled),
            })}
          </p>
          <p>
            {t('business.team.environmentStatus', {
              state: t(`extension.team.${current.environment}`),
            })}
          </p>
          {current.schedules.waitingForNode > 0 && (
            <p className={css.notice}>
              {t('business.team.waitingForNode', {
                count: number(current.schedules.waitingForNode),
              })}
            </p>
          )}
          {current.backgroundPaused && (
            <p className={css.notice}>{t('business.team.backgroundPaused')}</p>
          )}
          {current.needsPreparation.length > 0 && (
            <>
              <h4>{t('business.team.needsPreparation')}</h4>
              <ul className={css.changes}>
                {current.needsPreparation.slice(0, shown).map((item) => (
                  <li key={item.resourceId}>
                    <a
                      href={
                        '#employees?' + new URLSearchParams({ team, resource: item.resourceId })
                      }
                    >
                      {item.title}
                    </a>
                  </li>
                ))}
              </ul>
              {shown < current.needsPreparation.length && (
                <button type="button" onClick={() => setShown((value) => value + 20)}>
                  {t('teamWork.resume.more')}
                </button>
              )}
            </>
          )}
        </>
      )}
    </details>
  )
}
