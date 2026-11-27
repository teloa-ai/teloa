import { useContext, useState } from 'react'
import type { ExecutionModelDiagnostics } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { DiagnosticDownloadButton } from '../diagnostics/DiagnosticDownloadButton.tsx'
import { downloadExecution } from '../diagnostics/download.ts'
import { DeveloperToolsContext } from '../display/developer-tools.ts'

const labels: Readonly<Record<string, string>> = {
  running: 'status.running',
  requesting: 'workspaceModel.requesting',
  waiting: 'status.waiting',
  completed: 'status.completed',
  ok: 'status.completed',
  failed: 'status.failed',
  cancelled: 'status.cancelled',
  'rate-limited': 'workspaceModel.rateLimited',
  retry: 'workspaceModel.retryable',
  'service-unavailable': 'workspaceModel.retryable',
  backoff: 'workspaceModel.retryWait',
  'configuration-error': 'workspaceModel.configurationError',
  offline: 'workspaceModel.nodeOffline',
  'needs-review': 'workspaceModel.unconfirmed',
  uncertain: 'workspaceModel.unconfirmed',
}
export function modelStatusKey(status: string) {
  return labels[status] ?? 'status.unknown'
}

export function ExecutionDiagnostics({
  id,
  revision,
  expanded,
  onToggle,
}: {
  id: string
  revision: number
  expanded?: boolean
  onToggle?: () => void
}) {
  const { t, dateTime } = useI18n(),
    [localOpen, setLocalOpen] = useState(false)
  const open = expanded ?? localOpen
  const developerTools = useContext(DeveloperToolsContext)
  const result = useBusinessRead<ExecutionModelDiagnostics>(
    open ? '/executions/' + id + '/model-diagnostics' : null,
    revision,
    true,
  )
  const info = result.data
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={onToggle ?? (() => setLocalOpen(!open))}>
        {t('workspaceModel.diagnostics')}
      </button>
      {open &&
        (info ? (
          <>
            <dl>
              <dt>{t('workspaceModel.execution')}</dt>
              <dd>
                {info.executionId} · {t(modelStatusKey(info.phase))}
              </dd>
              <dt>Teloa Node</dt>
              <dd>
                {info.nodeId} ·{' '}
                {t(info.online ? 'workspaceModel.nodeOnline' : 'workspaceModel.nodeOffline')}
              </dd>
              <dt>{t('settings.workspace')}</dt>
              <dd>{info.environmentId}</dd>
              {developerTools && info.engineSessionId && (
                <>
                  <dt>{t('workspaceModel.engineSession')}</dt>
                  <dd>{info.engineSessionId}</dd>
                </>
              )}
              {info.dispatchedAt && (
                <>
                  <dt>{t('workspaceModel.dispatch')}</dt>
                  <dd>{dateTime(info.dispatchedAt)}</dd>
                </>
              )}
              {developerTools && (
                <>
                  <dt>{t('workspaceModel.confirmedThrough')}</dt>
                  <dd>{info.confirmedThrough}</dd>
                </>
              )}
              {info.latest && (
                <>
                  <dt>
                    {t('workspaceModel.attempt')} {info.latest.ordinal}
                  </dt>
                  <dd>
                    {info.latest.actualModel ?? info.latest.providerModel} ·{' '}
                    {t(modelStatusKey(info.latest.status))}
                  </dd>
                </>
              )}
            </dl>
            <DiagnosticDownloadButton id={id} download={downloadExecution} />
          </>
        ) : (
          <RequestStatus error={result.error} />
        ))}
    </div>
  )
}
