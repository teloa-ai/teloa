import { lazy, Suspense } from 'react'
import { ListTree } from 'lucide-react'
import type { DialogueEmployee } from '@teloa/protocol'
import type { I18nValue } from '../../i18n/provider.tsx'
import type { DirectoryOwner } from '../../work/directory-data.ts'
import type { BusinessTabTarget } from '../../conversation/inspection/use-conversation-panels.ts'
import type {
  TaskTabTarget,
  useTaskInspection,
} from '../../conversation/inspection/use-task-inspection.ts'
import { SidebarRightTabTitle } from '../../conversation/inspection/SidebarRightTabTitle.tsx'
import { SidebarRightTabBody } from '../../conversation/inspection/SidebarRightTabBody.tsx'
import { BusinessNavigationContext } from '../../business/route.ts'
import type { FileDockTab } from '../DockedFileTabs.tsx'
import css from '../FilePanels.module.css'

const ConversationOverview = lazy(
  () => import('../../conversation/overview/ConversationOverview.tsx'),
)
const TaskInspection = lazy(() => import('../../conversation/inspection/TaskInspection.tsx'))
const EmployeeInspection = lazy(
  () => import('../../conversation/inspection/EmployeeInspection.tsx'),
)
const BusinessPage = lazy(() => import('../../business/BusinessPage.tsx'))

export interface ConversationDetailTabs {
  t: I18nValue['t']
  owner: DirectoryOwner
  conversation: string
  workRevision: number
  overviewTab: boolean
  showOverview: () => void
  taskTab: TaskTabTarget | undefined
  task: ReturnType<typeof useTaskInspection>
  openTask: (item: TaskTabTarget, trigger: HTMLButtonElement) => void
  showTask: (item: TaskTabTarget) => void
  closeTask: () => void
  employeeTab: DialogueEmployee | undefined
  showEmployee: (id: string) => void
  closeEmployee: () => void
  businessTab: BusinessTabTarget | undefined
  businessTitle: string | undefined
  showBusiness: (href: string) => void
  closeBusiness: () => void
  onSessionRefresh: () => void
}
export function conversationDetailTabs({
  t,
  owner,
  conversation,
  workRevision,
  overviewTab,
  showOverview,
  taskTab,
  task,
  openTask,
  showTask,
  closeTask,
  employeeTab,
  showEmployee,
  closeEmployee,
  businessTab,
  businessTitle,
  showBusiness,
  closeBusiness,
  onSessionRefresh,
}: ConversationDetailTabs): FileDockTab[] {
  const work: FileDockTab[] = []
  const session = owner.sessionId
  if (overviewTab) {
    const name = t('overview.title')
    work.push({
      id: 'overview',
      name,
      title: (
        <span className={css.chip}>
          <ListTree size={15} />
          {name}
        </span>
      ),
      retain: true,
      select: showOverview,
      render: () => (
        <div className={css.body}>
          <Suspense fallback={null}>
            <ConversationOverview
              key={conversation}
              conversation={conversation}
              revision={workRevision}
              openTask={openTask}
            />
          </Suspense>
        </div>
      ),
    })
  }
  if (taskTab) {
    const name = task.view?.task.title ?? t('sidebarRight.tab.task')
    work.push({
      id: 'task:' + taskTab.id,
      name,
      title: (
        <SidebarRightTabTitle
          initialTitle={t('sidebarRight.tab.task')}
          title={task.view?.task.title}
        />
      ),
      select: () => showTask(taskTab),
      close: closeTask,
      render: () => (
        <div className={css.body} data-conversation-task-tab={taskTab.id}>
          <Suspense fallback={null}>
            <TaskInspection
              key={taskTab.id}
              read={task}
              session={session}
              draftScope={session + ':' + owner.workspace.id}
            />
          </Suspense>
        </div>
      ),
    })
  }
  if (employeeTab) {
    const name = employeeTab.name
    work.push({
      id: 'employee:' + employeeTab.id,
      name,
      title: name,
      retain: true,
      select: () => showEmployee(employeeTab.id),
      close: closeEmployee,
      render: () => (
        <div className={css.body} data-conversation-employee-tab={employeeTab.id}>
          <Suspense fallback={null}>
            <EmployeeInspection
              key={employeeTab.id}
              employee={employeeTab}
              session={session}
              revision={workRevision}
            />
          </Suspense>
        </div>
      ),
    })
  }
  if (businessTab) {
    const name = businessTitle ?? t('sidebarRight.tab.business')
    work.push({
      id: 'business:' + businessTab.team,
      name,
      title: name,
      select: () => showBusiness(businessTab.location),
      close: closeBusiness,
      render: () => (
        <div className={css.body} data-conversation-business-tab={businessTab.team}>
          <SidebarRightTabBody
            target={businessTab.team}
            hasEvidence={false}
            render={() => (
              <BusinessNavigationContext.Provider
                value={{ location: businessTab.location, follow: showBusiness }}
              >
                <Suspense fallback={null}>
                  <BusinessPage owner={owner} onSessionRefresh={onSessionRefresh} />
                </Suspense>
              </BusinessNavigationContext.Provider>
            )}
          />
        </div>
      ),
    })
  }
  return work
}
