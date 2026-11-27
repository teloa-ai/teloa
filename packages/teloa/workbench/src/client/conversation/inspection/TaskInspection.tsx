import { businessEvidence, workReport } from '@teloa/protocol'
import { z } from 'zod'
import { ArtifactAssetDownload } from '../../artifacts/ArtifactAssetPreview.tsx'
import { EvidenceList } from '../../artifacts/EvidenceList.tsx'
import { RequestStatus, useBusinessRead } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { TaskDetail } from '../../work/TaskDetail.tsx'
import { directoryLink } from '../../work/directory-route.ts'
import { SidebarRightTabBody } from './SidebarRightTabBody.tsx'
import type { useTaskInspection } from './use-task-inspection.ts'

const reportWithEvidence = z.object({
  id: z.uuid(),
  version: z.int().positive(),
  report: workReport,
  files: z.array(businessEvidence),
})

export default function TaskInspection({
  read,
  session,
}: {
  read: ReturnType<typeof useTaskInspection>
  session: string
}) {
  const { t } = useI18n()
  const selection = read.view
  const task = selection?.task
  const edition = selection?.edition
  const path =
    task && edition
      ? '/api/teams/' +
        task.teamId +
        '/assignments/' +
        task.id +
        '/delivery/versions/' +
        edition.version
      : null
  const result = useBusinessRead(path, read.revision, false, reportWithEvidence)
  const report =
    edition && result.data?.id === edition.id && result.data.version === edition.version
      ? result.data
      : undefined
  const files =
    report?.files.filter((file) =>
      report.report.evidence.some(
        (ref) =>
          ref.id === file.id &&
          ref.digest === file.digest &&
          ref.recordVersionId === file.recordVersionId,
      ),
    ) ?? []
  const retry = (
    <button type="button" onClick={read.refresh}>
      {t('common.retry')}
    </button>
  )
  if (read.failed)
    return (
      <p role="alert">
        {t('sidebarRight.tab.missingTarget')} {retry}
      </p>
    )
  if (!task) return <RequestStatus />
  return (
    <SidebarRightTabBody
      target={task.id}
      hasEvidence={files.length > 0}
      render={(view) =>
        view === 'evidence' && report ? (
          <EvidenceList
            entries={files.map((file) => ({
              kind: 'text',
              title: file.title,
              source: report.report.title + ' · v' + report.version,
              body: 'SHA-256 ' + file.digest,
            }))}
            actions={(index) =>
              files[index] && <ArtifactAssetDownload file={files[index]} employee={null} />
            }
          />
        ) : (
          <>
            <a href={directoryLink('tasks', { team: task.teamId, item: task.id })}>
              {t('business.tasks.openTask')}
            </a>
            {(result.error || (result.data && !report)) && (
              <p role="alert">
                {t('business.records.readError')} {retry}
              </p>
            )}
            <TaskDetail
              key={task.id}
              task={task}
              handoff={null}
              reportVersion={null}
              showExecutions={false}
              executionId={null}
              through={null}
              revision={read.revision}
              session={session}
              refresh={read.refresh}
            />
          </>
        )
      }
    />
  )
}
