import { useState } from 'react'
import { readReportEdition, type DialogueTaskCard } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import css from './HomeWorkRequestsDock.module.css'

type Edition = NonNullable<DialogueTaskCard['latestReport']>

export function AssignmentReportResult({
  card,
  edition,
}: {
  card: DialogueTaskCard
  edition: Edition
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <details className={css.report} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t('conversationStatus.viewResult')}</summary>
      {open && (
        <ReportBody
          key={edition.id + ':' + edition.status}
          path={
            '/api/teams/' +
            card.teamId +
            '/assignments/' +
            card.id +
            '/delivery/versions/' +
            edition.version
          }
          taskId={card.id}
          edition={edition}
        />
      )}
    </details>
  )
}

function ReportBody({ path, taskId, edition }: { path: string; taskId: string; edition: Edition }) {
  const { t, number } = useI18n()
  const [attempt, setAttempt] = useState(0)
  const read = useBusinessRead(path, attempt)
  const data = readReportEdition(read.data, taskId, edition.version, edition.id)
  if (read.error || (read.data !== undefined && !data))
    return (
      <p role="alert">
        {t('business.records.readError')}{' '}
        <button type="button" onClick={() => setAttempt((n) => n + 1)}>
          {t('common.retry')}
        </button>
      </p>
    )
  if (!data) return <RequestStatus />
  return (
    <div data-report-version={data.version}>
      <p>
        <strong>{data.report.title}</strong> ·{' '}
        {t('business.tasks.artifact.version', { version: number(data.version) })} ·{' '}
        {t('delivery.' + data.status)}
      </p>
      <p className={css.result}>{data.report.body}</p>
    </div>
  )
}
