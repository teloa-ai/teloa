import { useState } from 'react'
import { teamSkillHostStatus, type ProgramExecutionHost } from '@teloa/protocol'
import { useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'

export function ProgramHostStatus({
  team,
  host,
  kind,
}: {
  team: string
  host: ProgramExecutionHost
  kind: 'skill' | 'application'
}) {
  const { t, dateTime } = useI18n()
  return (
    <>
      {host.registration === 'registered' ? (
        <LiveHostStatus
          key={host.nodeId + ':' + host.revision}
          team={team}
          host={host}
          kind={kind}
        />
      ) : kind === 'skill' ? (
        <p>{t('program.isolation')}</p>
      ) : null}
      <p>{t('program.host.' + host.registration)}</p>
      {host.registration === 'registered' && (
        <dl>
          <dt>{t('program.hostReceipt')}</dt>
          <dd>
            {host.lastVerifiedReceiptAt ? (
              <time dateTime={host.lastVerifiedReceiptAt}>
                {dateTime(host.lastVerifiedReceiptAt)}
              </time>
            ) : (
              t('program.hostNoReceipt')
            )}
          </dd>
        </dl>
      )}
    </>
  )
}

function LiveHostStatus({
  team,
  host,
  kind,
}: {
  team: string
  host: Extract<ProgramExecutionHost, { registration: 'registered' }>
  kind: 'skill' | 'application'
}) {
  const { t, dateTime } = useI18n()
  const [attempt, check] = useState(0)
  const labels = {
    pending: kind === 'skill' ? 'program.isolation' : 'program.host.isolationPending',
    scripts: kind === 'skill' ? 'program.host.scripts' : 'program.host.isolationPassed',
    'receipts-only': 'program.host.receiptsOnly',
    'isolation-unavailable': 'program.host.noIsolation',
  }
  const { data, error } = useBusinessRead(
    attempt
      ? '/api/teams/' +
          encodeURIComponent(team) +
          '/skill-host/status?' +
          new URLSearchParams({ node: host.nodeId, revision: String(host.revision) })
      : null,
    attempt,
    false,
    teamSkillHostStatus,
  )
  return (
    <section>
      <p role="status">{t(labels[data?.observation.mode ?? 'pending'])}</p>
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
