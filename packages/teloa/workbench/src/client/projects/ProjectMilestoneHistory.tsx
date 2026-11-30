import { useState } from 'react'
import type { MilestoneDeliveryHistory, ProjectDetail } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { projectMilestoneLink } from './route.ts'
import { ProjectMilestoneSubmission } from './ProjectMilestoneSubmission.tsx'
import css from './ProjectWorkspace.module.css'

export function ProjectMilestoneHistory({
  project,
  stage,
  owner,
  scope,
  revision,
  refresh,
  close,
}: {
  project: ProjectDetail
  stage: string
  owner: string
  scope: string
  revision: number
  refresh: () => void
  close: () => void
}) {
  const { t, number } = useI18n()
  const [cursors, setCursors] = useState<number[]>([])
  const before = cursors.at(-1)
  const path = '/api/projects/' + project.id + '/milestones/' + stage + '/deliveries'
  const read = useBusinessRead<MilestoneDeliveryHistory>(
    before === undefined ? path : path + '?before=' + before,
    revision,
    true,
  )
  const history = read.data
  const next = history?.next
  return (
    <ContextDrawer title={t('project.milestones.deliveries')} close={close}>
      {!history ? (
        <RequestStatus error={read.error} retry={refresh} />
      ) : history.items.length ? (
        <div className={css.relationSection}>
          <ul>
            {history.items.map((item) => (
              <li key={item.id}>
                <div>
                  <a
                    className={css.itemOpen}
                    href={projectMilestoneLink(project.id, item.id, location.hash)}
                    onClick={close}
                  >
                    {item.title} · v{number(item.version)}
                  </a>
                  <small>{t('delivery.' + item.status)}</small>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p>{t('project.milestones.noDelivery')}</p>
      )}
      {before !== undefined && (
        <button type="button" onClick={() => setCursors((current) => current.slice(0, -1))}>
          {t('components.previous')}
        </button>
      )}
      {next != null && (
        <button type="button" onClick={() => setCursors((current) => [...current, next])}>
          {t('components.next')}
        </button>
      )}
      {before === undefined && (
        <ProjectMilestoneSubmission
          project={project}
          stage={stage}
          owner={owner}
          scope={scope}
          path={path}
          history={history}
          revision={revision}
          refresh={refresh}
          onSaved={(id) => {
            close()
            location.hash = projectMilestoneLink(project.id, id, location.hash)
          }}
        />
      )}
    </ContextDrawer>
  )
}
