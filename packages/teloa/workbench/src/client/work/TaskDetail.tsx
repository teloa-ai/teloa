import type { TaskDirectoryRow } from '@teloa/protocol'
import { projectLink } from '../projects/route.ts'
import { groupLink } from '../groups/route.ts'
import { businessLink } from '../business/route.ts'
import { useI18n } from '../i18n/provider.tsx'
import { TaskControls } from './TaskControls.tsx'
import { TaskMaterialReferences } from './TaskMaterialReferences.tsx'
import { TaskResponsibilityPanel } from './TaskResponsibility.tsx'
import { TaskSkillFacts } from './TaskSkillFacts.tsx'
import { TaskCompletion } from './TaskCompletion.tsx'
import { EmployeeApiWorkPanel } from '../integrations/EmployeeApiWorkPanel.tsx'
import { CrossTeamHandoffs } from './handoffs/CrossTeamHandoffs.tsx'
import { RecordChangeList } from '../business/BusinessChangeSetPreview.tsx'
import { TaskExecutions } from './TaskExecutions.tsx'
import { WorkBudgetPanel } from './WorkBudgetPanel.tsx'
import { directoryLink } from './directory-route.ts'
import { taskOwnerLabel, taskStateLabel } from './TaskList.tsx'
import { TaskDialogueDraft } from './TaskDialogueDraft.tsx'
import { TaskEnvironmentCopy } from './TaskEnvironmentCopy.tsx'
import css from './TaskPage.module.css'
export function TaskDetail({
  task,
  handoff,
  reportVersion,
  showExecutions,
  executionId,
  through,
  revision,
  session,
  draftScope,
  refresh,
}: {
  task: TaskDirectoryRow
  handoff: string | null
  reportVersion: number | null
  showExecutions: boolean
  executionId: string | null
  through: string | null
  revision: number
  session: string
  draftScope: string
  refresh: () => void
}) {
  const { t } = useI18n()
  const closed = ['completed', 'cancelled'].includes(task.state)
  const basis =
    task.factId && task.recordVersionId
      ? { factId: task.factId, recordVersionId: task.recordVersionId }
      : task.occurrence && task.planId
        ? { planId: task.planId, occurrenceId: task.occurrence.id }
        : task.briefId
          ? { briefId: task.briefId }
          : null
  if (showExecutions)
    return (
      <>
        <h2>{task.title}</h2>
        <a href={directoryLink('tasks', { item: task.id })}>{t('p6.preparedPrompt.backTask')}</a>
        <TaskExecutions task={task} revision={revision} executionId={executionId} />
      </>
    )
  if (through && basis)
    return (
      <TaskCompletion
        session={session}
        team={task.teamId}
        taskId={task.id}
        initialVersion={reportVersion}
        through={through}
        basis={basis}
      />
    )
  return (
    <>
      <header className={css.pageHeader}>
        <div>
          <h2>{task.title}</h2>
          <p>
            {task.teamName} · {taskStateLabel(task.state, t)}
            {task.briefKind === 'manual' && <> · {t('task.detail.manualSource')}</>}
          </p>
        </div>
      </header>
      {task.goal && <p>{task.goal}</p>}
      {task.templateVersionId && (
        <TaskSkillFacts team={task.teamId} task={task.id} revision={revision} />
      )}
      {task.briefKind === 'external' && (
        <EmployeeApiWorkPanel
          key={session + ':' + task.id}
          taskId={task.id}
          revision={revision}
          session={session}
        />
      )}
      {task.criteria && (
        <div>
          <h3>{t('project.staffing.criteria')}</h3>
          <p>{task.criteria}</p>
        </div>
      )}
      {task.employeeId &&
      (task.planId || task.briefId) &&
      task.briefKind !== 'handoff' &&
      task.briefKind !== 'external' ? (
        <TaskResponsibilityPanel
          task={task}
          revision={revision}
          session={session}
          refresh={refresh}
        />
      ) : (
        <dl>
          <dt>{t('task.detail.currentOwnerLabel')}</dt>
          <dd>{taskOwnerLabel(task, t)}</dd>
        </dl>
      )}
      <div className={css.buttons}>
        <TaskDialogueDraft task={task} revision={revision} session={session} scope={draftScope} />
        {task.sourceGroupId && task.sourceMessageId && (
          <a href={groupLink(task.sourceGroupId, task.sourceMessageId)}>
            {t('memory.messageSource')}
          </a>
        )}
        {task.sourceConversationId && (
          <a
            href={
              '#conversation=' +
              task.sourceConversationId +
              (task.sourceMessageId ? '&message=' + task.sourceMessageId : '')
            }
          >
            {t('memory.messageSource')}
          </a>
        )}
        {task.projectId && <a href={projectLink(task.projectId)}>{t('project.overview.title')}</a>}
        {task.occurrence && (
          <>
            <dt>{t('planWork.trigger')}</dt>
            <dd>
              <time dateTime={task.occurrence.scheduledAt}>
                {task.occurrence.localTime} · {task.occurrence.timezone}
              </time>
              {task.occurrence.missedCount > 0 && (
                <> · {t('work.cadence.clockGap', { count: task.occurrence.missedCount })}</>
              )}
            </dd>
          </>
        )}
        {task.recordId && (
          <a
            href={businessLink(new URLSearchParams(), {
              team: task.teamId,
              section: 'data',
              record: task.recordId,
              version: task.recordVersionId,
              fact: task.factId,
              task: task.id,
            })}
          >
            {t('planWork.businessRecords')}
          </a>
        )}
        {task.planId && (
          <a href={directoryLink('plans', { item: task.planId, team: task.teamId })}>
            {t('continuous.detail.planTitle')}
          </a>
        )}
      </div>
      {(task.planId || task.briefId) && (
        <TaskControls task={task} session={session} refresh={refresh} />
      )}
      {task.environmentCopyFrom && (
        <p>
          <a href={directoryLink('tasks', { item: task.environmentCopyFrom })}>
            {t('task.environmentCopy.original')}
          </a>
        </p>
      )}
      {!task.employeeId && task.briefKind === 'conversation' && task.sourceConversationId && (
        <TaskEnvironmentCopy
          key={task.id}
          task={task}
          sourceConversation={task.sourceConversationId}
          session={session}
          revision={revision}
        />
      )}
      {(task.planId || task.briefId) && (
        <CrossTeamHandoffs
          task={task}
          initialHandoff={handoff}
          revision={revision}
          refresh={refresh}
        />
      )}
      {task.employeeId && (task.planId || task.briefId) && (
        <TaskMaterialReferences
          key={task.id + ':' + task.employeeId}
          team={task.teamId}
          taskId={task.id}
          employee={task.employeeId}
          revision={revision}
          closed={closed}
          refresh={refresh}
        />
      )}
      <TaskExecutions task={task} revision={revision} />
      {task.employeeId && (
        <RecordChangeList team={task.teamId} task={task.id} revision={revision} />
      )}
      {basis && (
        <TaskCompletion
          session={session}
          team={task.teamId}
          initialVersion={reportVersion}
          taskId={task.id}
          basis={basis}
        />
      )}
      {(task.planId || task.briefId) && (
        <WorkBudgetPanel team={task.teamId} taskId={task.id} revision={revision} />
      )}
    </>
  )
}
