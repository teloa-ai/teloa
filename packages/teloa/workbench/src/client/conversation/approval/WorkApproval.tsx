import type { BackgroundRecord } from '@teloa/protocol'
import { ApprovalPanel } from './ApprovalPanel.tsx'
import { ApprovalParameters } from './ApprovalParameters.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { DelegatedApproval } from './DelegatedApproval.tsx'

export function WorkApproval({
  record,
  decide,
  revision = 0,
}: {
  record: BackgroundRecord
  decide: (record: BackgroundRecord, decision: 'approved' | 'rejected') => Promise<void>
  revision?: number
}) {
  const { t } = useI18n()
  return (
    <>
      <ApprovalPanel
        pending={{
          key: record.approvalId,
          toolName: record.tool.tool,
          answerable: true,
          answer: (outcome) => decide(record, outcome === 'allowed-once' ? 'approved' : 'rejected'),
        }}
        reason={record.title}
        t={t}
        detail={
          <div>
            <dl>
              <dt>{t('approvalPrompt.toolAction')}</dt>
              <dd>
                {record.tool.tool} · {record.tool.action}
              </dd>
              <dt>{t('approvalPrompt.targetAccount')}</dt>
              <dd>
                {record.source
                  ? [
                      record.source.application,
                      record.source.connection,
                      record.source.account,
                    ].join(' · ')
                  : [record.tool.target, record.tool.account].join(' · ')}
              </dd>
              {record.source && (
                <>
                  <dt>{t('approvalPrompt.requester')}</dt>
                  <dd>
                    {record.source.requestedBy.name ??
                      (record.source.requestedBy.kind === 'owner'
                        ? t('approvalPrompt.owner')
                        : record.source.requestedBy.id)}
                  </dd>
                  <dt>{t('approvalPrompt.sourceVersion')}</dt>
                  <dd>{record.source.recordVersionId}</dd>
                </>
              )}
              <dt>{t('place.environment')}</dt>
              <dd>{record.environmentId}</dd>
            </dl>
            <ApprovalParameters record={record} preview />
          </div>
        }
      />
      {record.source?.requestedBy.kind === 'employee' && (
        <DelegatedApproval record={record} revision={revision} />
      )}
    </>
  )
}
