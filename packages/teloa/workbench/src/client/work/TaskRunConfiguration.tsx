import { useMemo, useState } from 'react'
import { taskRunConfiguration } from '@teloa/protocol'
import { useBusinessRead } from '../business/read.tsx'
import { FileTypeIcon } from '../conversation/primitives/FileTypeIcon.tsx'
import { useI18n } from '../i18n/provider.tsx'
import css from './TaskRunConfiguration.module.css'

export function TaskRunConfiguration({
  task,
  execution,
  revision,
}: {
  task: string
  execution: string
  revision: number
}) {
  const { t, dateTime } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const path = '/api/work/tasks/' + task + '/executions/' + execution + '/configuration'
  const schema = useMemo(
    () => taskRunConfiguration.refine((record) => record.executionId === execution),
    [execution],
  )
  const read = useBusinessRead(path, revision + attempt, 'error', schema)
  const record = read.data
  if (!record) {
    if (!read.error) return <p role="status">{t('taskExecution.flow.loading')}</p>
    return (
      <div role="alert">
        {t('business.records.readError')}{' '}
        <button type="button" onClick={() => setAttempt((n) => n + 1)}>
          {t('common.retry')}
        </button>
      </div>
    )
  }
  return (
    <section data-run-input={record.messageId}>
      <p>{record.settings?.goal ?? record.title}</p>
      {!!record.files.length && (
        <div data-message-attachments>
          {record.files.map((file) => (
            <a
              key={file.editionId + ':' + file.kind + ':' + file.id}
              href={[path, 'files', file.editionId, file.kind, file.id].join('/')}
              download={file.title}
            >
              <FileTypeIcon path={file.title} /> {file.title}
            </a>
          ))}
        </div>
      )}
      <details
        className={css.configuration}
        open={expanded}
        onToggle={(e) => setExpanded(e.currentTarget.open)}
      >
        <summary>{t('task.detail.viewRunConfiguration')}</summary>
        {record.settings?.goal && record.settings.goal !== record.title && <p>{record.title}</p>}
        <dl>
          {record.settings?.criteria && (
            <>
              <dt>{t('project.staffing.criteria')}</dt>
              <dd>{record.settings.criteria}</dd>
            </>
          )}
          {record.directory && (
            <>
              <dt>{t('task.detail.runDirectory')}</dt>
              <dd>
                <code>{record.directory}</code>
              </dd>
            </>
          )}
          {record.settings?.model && (
            <>
              <dt>{t('executionTeam.model')}</dt>
              <dd>{record.settings.model}</dd>
            </>
          )}
          {record.issuedAt && (
            <>
              <dt>{t('task.detail.runIssuedAt')}</dt>
              <dd>
                <time dateTime={record.issuedAt}>{dateTime(record.issuedAt)}</time>
              </dd>
            </>
          )}
        </dl>
      </details>
    </section>
  )
}
