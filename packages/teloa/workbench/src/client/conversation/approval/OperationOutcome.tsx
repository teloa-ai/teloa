import type { BackgroundRecord } from '@teloa/protocol'
import type { MessageKey } from '../../i18n/messages.ts'
import { useI18n } from '../../i18n/provider.tsx'

const decisions = new Map<string, MessageKey>([
  ['pending', 'approvalCard.status.pending'],
  ['approved', 'approvalCard.status.approved'],
  ['rejected', 'approvalCard.status.denied'],
  ['revoked', 'common.withdrawn'],
  ['expired', 'approvalCard.status.expired'],
])

const effects = {
  waiting: 'taskExecution.operation.notIssued',
  ready: 'taskExecution.operation.notIssued',
  issued: 'taskExecution.operation.issued',
  confirmed: 'task.detail.operation.verified',
  unverified: 'task.detail.operation.unknown',
  cancelled: 'status.cancelled',
} as const satisfies Record<BackgroundRecord['operationState'], MessageKey>

export function OperationOutcome({ record }: { record: BackgroundRecord }) {
  const { t } = useI18n()
  const effect = Object.hasOwn(effects, record.operationState)
    ? effects[record.operationState]
    : 'status.unknown'
  return (
    <>
      <p role="status">
        <span>{t(decisions.get(record.approval) ?? 'status.unknown')}</span> ·{' '}
        <span>{t(effect)}</span>
      </p>
      {record.reason && (
        <p>
          {record.reason === 'connection_lost_after_permit'
            ? t('taskExecution.operation.disconnected')
            : record.reason}
        </p>
      )}
      {record.receipt && <p>{record.receipt}</p>}
    </>
  )
}
