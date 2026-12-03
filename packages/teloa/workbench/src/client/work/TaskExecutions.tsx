import { useState } from 'react'
import {
  readReportEdition,
  type BackgroundRecord,
  type ReportDetail,
  type TaskDirectoryRow,
  type TaskExecutionPage,
  type TaskExecutionRow,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useMousePress } from '../use-mouse-press.ts'
import { useI18n } from '../i18n/provider.tsx'
import type { MessageKey } from '../i18n/messages.ts'
import { StatusPill, type StatusPillTone } from '../StatusPill.tsx'
import { ExecutionDiagnostics } from '../models/ExecutionDiagnostics.tsx'
import { ModelUsage } from '../models/ConversationUsage.tsx'
import { ExecutionTeamEntry } from '../conversation/agent-team/ExecutionTeamEntry.tsx'
import { DelegatedApproval } from '../conversation/approval/DelegatedApproval.tsx'
import { ApprovalParameters } from '../conversation/approval/ApprovalParameters.tsx'
import { OperationOutcome } from '../conversation/approval/OperationOutcome.tsx'
import { TaskRunConfiguration } from './TaskRunConfiguration.tsx'
import { QuotaWaitNotice } from './QuotaWaitNotice.tsx'
import { ReportEvidenceLink } from './ReportEvidenceLink.tsx'
import css from './TaskPage.module.css'

const executionStates = new Map<string, readonly [MessageKey, StatusPillTone]>([
  ['queued', ['taskExecution.state.queued', 'neutral']],
  ['accepted', ['taskExecution.phase.accepted', 'info']],
  ['running', ['status.running', 'info']],
  ['waiting', ['status.waiting', 'warn']],
  ['waiting-approval', ['approvalCard.status.pending', 'warn']],
  ['completed', ['status.completed', 'good']],
  ['cancelled', ['status.cancelled', 'muted']],
  ['failed', ['status.failed', 'danger']],
  ['needs-review', ['attention.review', 'warn']],
])

function ExecutionStatus({ state }: { state: string }) {
  const { t } = useI18n()
  const [label, tone] = executionStates.get(state) ?? ['status.unknown', 'neutral']
  return <StatusPill tone={tone}>{t(label)}</StatusPill>
}

function ExecutionDetail({
  task,
  run,
  revision,
}: {
  task: TaskDirectoryRow
  run: TaskExecutionRow
  revision: number
}) {
  const { t } = useI18n()
  const [reportAttempt, retryReport] = useState(0)
  const report = useBusinessRead<ReportDetail>(
    run.reportId && run.reportVersion
      ? '/api/teams/' +
          task.teamId +
          '/assignments/' +
          task.id +
          '/delivery/versions/' +
          run.reportVersion
      : null,
    revision + reportAttempt,
  )
  const savedReport =
    run.reportVersion && run.reportId
      ? readReportEdition(report.data, task.id, run.reportVersion, run.reportId)
      : undefined
  const [approvalAttempt, retryApproval] = useState(0)
  const operation = useBusinessRead<BackgroundRecord>(
    run.approvalId ? '/api/approvals/' + run.approvalId : null,
    revision + approvalAttempt,
    true,
  )
  const received = operation.data
  const approval =
    received &&
    received.approvalId === run.approvalId &&
    received.executionId === run.id &&
    received.taskId === task.id &&
    received.conversationId === task.conversationId
      ? received
      : undefined
  return (
    <div className={css.block} data-execution-detail={run.id}>
      <p>
        {t('task.detail.executionOutcome')} · <ExecutionStatus state={run.state} />
        {run.reason &&
          ' · ' +
            (run.reason === 'team_mcp_action_node_required'
              ? t('mcp.action.updateNode')
              : run.reason)}
      </p>
      <details className={css.technicalDetails}>
        <summary>{t('workspaceModel.execution')}</summary>
        <dl>
          <dt>{t('workspaceModel.execution')}</dt>
          <dd>
            <code>{run.id}</code>
          </dd>
          {run.workflowId && (
            <>
              <dt>Temporal</dt>
              <dd>
                <code>{run.workflowId}</code>
              </dd>
            </>
          )}
        </dl>
      </details>
      {run.quotaWait && <QuotaWaitNotice {...run.quotaWait} />}
      {run.purpose && (
        <TaskRunConfiguration task={task.id} execution={run.id} revision={revision} />
      )}
      {run.nodeId && <ExecutionDiagnostics id={run.id} revision={revision} />}
      {run.nodeId && (
        <ModelUsage path={'/executions/' + run.id + '/model-usage'} revision={revision} />
      )}
      {run.hasExecutionTeam && (
        <ExecutionTeamEntry task={task.id} execution={run.id} revision={revision} />
      )}
      {run.waitingForEvidence && (
        <section>
          <h3>{t('delivery.gap.open')}</h3>
          <p>{run.waitingForEvidence.reason}</p>
          <ul>
            {run.waitingForEvidence.gaps.map((gap) => (
              <li key={gap.id}>{gap.title}</li>
            ))}
          </ul>
        </section>
      )}
      {run.reportId &&
        (savedReport ? (
          <section>
            <h3>
              {savedReport.report.title} · v{run.reportVersion}
            </h3>
            <p>{savedReport.report.body}</p>
            <ul>
              {savedReport.report.evidence.map((ref) => {
                const file = savedReport.files.find(
                  (candidate) => candidate.id === ref.id && candidate.digest === ref.digest,
                )
                return (
                  <li key={ref.id}>
                    {file ? (
                      <ReportEvidenceLink file={file} />
                    ) : (
                      <a href={'/api/teams/' + task.teamId + '/evidence/' + ref.id + '/content'}>
                        {t('delivery.evidence')}
                      </a>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        ) : (
          <RequestStatus
            error={
              report.error ??
              (report.data !== undefined || !run.reportVersion
                ? t('task.directory.responseMismatch')
                : undefined)
            }
            retry={() => retryReport((n) => n + 1)}
          />
        ))}
      {run.approvalId &&
        (approval ? (
          <section>
            <h3>{approval.title}</h3>
            <OperationOutcome record={approval} />
            <p>{approval.tool.target}</p>
            <ApprovalParameters record={approval} />
            {approval.source?.requestedBy.kind === 'employee' && (
              <DelegatedApproval record={approval} revision={revision} />
            )}
          </section>
        ) : operation.error || received ? (
          <p role="alert">
            {t('business.records.readError')}{' '}
            <button type="button" onClick={() => retryApproval((n) => n + 1)}>
              {t('common.retry')}
            </button>
          </p>
        ) : (
          <RequestStatus />
        ))}
    </div>
  )
}
export function TaskExecutions({
  task,
  revision,
  executionId = null,
}: {
  task: TaskDirectoryRow
  revision: number
  executionId?: string | null
}) {
  const { t, dateTime } = useI18n(),
    [selected, setSelected] = useState<string | null>(executionId),
    [pages, setPages] = useState<(string | null)[]>([null]),
    [attempt, retry] = useState(0)
  const mouse = useMousePress()
  const cursor = pages.at(-1)
  const query = new URLSearchParams()
  if (executionId !== null) query.set('execution', executionId)
  else if (cursor) query.set('before', cursor)
  const read = useBusinessRead<TaskExecutionPage>(
    '/api/work/tasks/' + task.id + '/executions' + (query.size ? '?' + query : ''),
    revision + attempt,
    true,
  )
  const result = read.data
  const page =
    result?.taskId === task.id &&
    Array.isArray(result.items) &&
    result.items.every((run) => typeof run?.id === 'string') &&
    (executionId === null ||
      (result.next === null && result.items.length === 1 && result.items[0]?.id === executionId))
      ? result
      : undefined
  const chosen = page?.items.find((r) => r.id === selected)
  return (
    <section className={css.block} aria-label={t('taskExecution.flow.open')}>
      <h3>{t('taskExecution.flow.open')}</h3>
      {page ? (
        <>
          {!page.items.length && <p>{t('taskExecution.empty')}</p>}
          <ul>
            {page.items.map((run) => (
              <li key={run.id}>
                <button
                  type="button"
                  {...mouse}
                  data-execution-id={run.id}
                  aria-expanded={run.id === selected}
                  onClick={() => setSelected((id) => (id === run.id ? null : run.id))}
                >
                  {dateTime(run.createdAt)} · <ExecutionStatus state={run.state} />
                </button>
              </li>
            ))}
          </ul>
          {chosen && (
            <ExecutionDetail key={chosen.id} task={task} run={chosen} revision={revision} />
          )}
          <div className={css.buttons}>
            {pages.length > 1 && (
              <button onClick={() => setPages((p) => p.slice(0, -1))}>
                {t('continuous.detail.back')}
              </button>
            )}
            {page.next && (
              <button onClick={() => setPages((p) => [...p, page.next])}>
                {t('plan.directory.more')}
              </button>
            )}
          </div>
        </>
      ) : (
        <RequestStatus
          error={
            read.error ?? (result !== undefined ? t('task.directory.responseMismatch') : undefined)
          }
          retry={() => retry((n) => n + 1)}
        />
      )}
    </section>
  )
}
