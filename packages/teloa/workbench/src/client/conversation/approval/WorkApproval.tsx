import type { BackgroundRecord } from '@teloa/protocol'
import { ApprovalPanel } from './ApprovalPanel.tsx'
import { zh, en } from './locales.ts'
import { useI18n } from '../../i18n/provider.tsx'

export function WorkApproval({
  record,
  decide,
}: {
  record: BackgroundRecord
  decide: (record: BackgroundRecord, decision: 'approved' | 'rejected') => Promise<void>
}) {
  const { locale } = useI18n(),
    chinese = locale.startsWith('zh'),
    words = chinese ? zh : en
  const parameters = JSON.stringify(record.parameters, null, 2)
  const abbreviated = parameters.length > 4096
  return (
    <ApprovalPanel
      pending={{
        key: record.approvalId,
        toolName: record.tool.tool,
        answerable: true,
        answer: (outcome) => decide(record, outcome === 'allowed-once' ? 'approved' : 'rejected'),
      }}
      reason={record.title}
      t={(key, fields) => words[key].replace('{toolName}', fields?.toolName ?? '')}
      detail={
        <div>
          <dl>
            <dt>{chinese ? '工具和动作' : 'Tool and action'}</dt>
            <dd>
              {record.tool.tool} · {record.tool.action}
            </dd>
            <dt>{chinese ? '目标和账号' : 'Target and account'}</dt>
            <dd>
              {record.tool.target} · {record.tool.account}
            </dd>
            <dt>{chinese ? '执行环境' : 'Environment'}</dt>
            <dd>{record.environmentId}</dd>
          </dl>
          {abbreviated && (
            <p>
              {chinese ? '参数预览（已截断）' : 'Parameter preview (truncated)'}
              <br />
              {parameters.slice(0, 512)}…
            </p>
          )}
          <details open={!abbreviated}>
            <summary>{chinese ? '完整参数' : 'Full parameters'}</summary>
            <pre>{parameters}</pre>
          </details>
          <small>SHA-256 {record.digest}</small>
        </div>
      }
    />
  )
}
