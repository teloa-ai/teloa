import { useState } from 'react'
import { teamSkillHostStatus } from '@teloa/protocol'
import { useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'

const modeLabels = {
  scripts: 'program.host.scripts',
  'receipts-only': 'program.host.receiptsOnly',
  'isolation-unavailable': 'program.host.noIsolation',
} as const

export function TeamSkillHostStatus({ team }: { team: string }) {
  const { t, dateTime } = useI18n()
  const [attempt, check] = useState(0)
  const { data, error } = useBusinessRead(
    attempt ? '/api/teams/' + encodeURIComponent(team) + '/skill-host/status' : null,
    attempt,
    false,
    teamSkillHostStatus,
  )
  return (
    <section>
      <p role="status">{t(data ? modeLabels[data.observation.mode] : 'program.isolation')}</p>
      {data && (
        <p>
          {t('program.host.observedAt')}{' '}
          <time dateTime={data.observedAt}>{dateTime(data.observedAt)}</time>
        </p>
      )}
      {data?.observation.mode === 'scripts' && (
        <p>
          {t('program.host.isolatedAt')}{' '}
          <time dateTime={data.observation.isolationCheckedAt}>
            {dateTime(data.observation.isolationCheckedAt)}
          </time>
        </p>
      )}
      {error && (
        <p role="alert">
          {t(
            error === 'skill_host_status_not_negotiated'
              ? 'program.host.unsupported'
              : 'program.host.noResponse',
          )}
        </p>
      )}
      <button
        type="button"
        disabled={attempt > 0 && !data && !error}
        onClick={() => check((n) => n + 1)}
      >
        {t('program.host.check')}
      </button>
    </section>
  )
}
