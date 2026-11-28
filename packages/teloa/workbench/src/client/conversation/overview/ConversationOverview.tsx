import { useEffect, useReducer, useRef, useState } from 'react'
import { ChevronRight, Sparkles } from 'lucide-react'
import {
  readReportEdition,
  type ConversationFile,
  type ConversationOverviewReport,
  type ConversationOverviewTask,
  type ReportDetail,
} from '@teloa/protocol'
import { ArtifactPanel } from '../../artifacts/ArtifactPanel.tsx'
import { ConversationFileDetail } from '../../artifacts/ConversationFiles.tsx'
import { ArtifactReader } from '../../artifacts/ArtifactReader.tsx'
import { reportDownload } from '../../artifacts/report-download.ts'
import { RequestStatus } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { teamRequest } from '../../teams-client.ts'
import { useDirectoryPages } from '../../work/directory-data.ts'
import { directoryLink } from '../../work/directory-route.ts'
import { taskStateLabel } from '../../work/TaskList.tsx'
import { ResourceCitationHistory } from './ResourceCitationHistory.tsx'
import { WorkArtifactCard } from './WorkArtifactCard.tsx'
import css from './ConversationWorkOverview.module.css'

function downloadLink(file: { download: string; href: string }) {
  const link = Object.assign(document.createElement('a'), file)
  document.body.append(link)
  link.click()
  link.remove()
}

function SectionHeading({ label, count }: { label: string; count?: number | undefined }) {
  return (
    <h2 className={css.heading}>
      {label}
      {count !== undefined && <span className={css.count}>{count}</span>}
    </h2>
  )
}
function MoreRows({
  read,
}: {
  read: Pick<ReturnType<typeof useDirectoryPages>, 'fresh' | 'page' | 'loadingMore' | 'more'>
}) {
  const { t } = useI18n()
  return read.page?.next ? (
    <button
      type="button"
      className={css.textButton}
      disabled={!read.fresh || read.loadingMore}
      onClick={() => void read.more()}
    >
      {t('project.overview.loadMore')}
    </button>
  ) : null
}
function TaskCard({
  task,
  open,
}: {
  task: ConversationOverviewTask
  open: (task: ConversationOverviewTask, trigger: HTMLButtonElement) => void
}) {
  const { t } = useI18n()
  return (
    <article className={css.workCard} data-work-task={task.id}>
      <div className={css.workTitle}>
        <Sparkles size={16} />
        <strong>{task.title}</strong>
      </div>
      <p className={css.workDescription}>{task.teamName}</p>
      <div className={css.workMeta}>
        <span className={css.status} data-status={task.state}>
          {taskStateLabel(task.state, t)}
        </span>
        <button
          type="button"
          className={css.textButton}
          onClick={(event) => open(task, event.currentTarget)}
        >
          {t('overview.record')}
        </button>
        {task.planId && (
          <button
            type="button"
            className={css.textButton}
            onClick={() => {
              location.hash = directoryLink('plans', { team: task.teamId, item: task.planId })
            }}
          >
            {t('navigation.plans')}
          </button>
        )}
      </div>
    </article>
  )
}

export default function ConversationOverview({
  conversation,
  revision,
  openTask,
}: {
  conversation: string
  revision: number
  openTask: (task: ConversationOverviewTask, trigger: HTMLButtonElement) => void
}) {
  const { t } = useI18n()
  const [retry, refresh] = useReducer((n: number) => n + 1, 0)
  const root = '/conversations/' + conversation + '/overview/'
  const options = { preserveVisibleRange: true }
  const active = useDirectoryPages<ConversationOverviewTask>(
    root + 'active',
    revision + retry,
    options,
  )
  const ended = useDirectoryPages<ConversationOverviewTask>(
    root + 'ended',
    revision + retry,
    options,
  )
  const reports = useDirectoryPages<ConversationOverviewReport>(
    root + 'reports',
    revision + retry,
    options,
  )
  const history = useDirectoryPages<ConversationOverviewReport>(
    root + 'history',
    revision + retry,
    options,
  )
  const files = useDirectoryPages<ConversationFile>(
    '/conversations/' + conversation + '/files',
    revision + retry,
    { preserveVisibleRange: true, cursorParameter: 'before' },
  )
  const [selectedFile, selectFile] = useState<ConversationFile>()
  const [preview, setPreview] = useState<ConversationOverviewReport>()
  const [downloadError, setDownloadError] = useState(false)
  const request = useRef<AbortController>()
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])
  async function download(item: ConversationOverviewReport) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setDownloadError(false)
    try {
      const report = await teamRequest<ReportDetail>(
        '/api/teams/' +
          item.teamId +
          '/assignments/' +
          item.taskId +
          '/delivery/versions/' +
          item.version,
        'GET',
        undefined,
        controller.signal,
      )
      if (controller.signal.aborted) return
      const edition = readReportEdition(report, item.taskId, item.version, item.id)
      if (!edition) throw new Error('report_version_mismatch')
      downloadLink(reportDownload(item.taskId, edition))
    } catch {
      if (!controller.signal.aborted) setDownloadError(true)
    }
  }
  const card = (item: ConversationOverviewReport) => (
    <WorkArtifactCard
      key={item.id}
      label={item.title}
      detail={
        <>
          {t(
            item.direct && item.status === 'accepted'
              ? 'delivery.direct'
              : 'delivery.' + item.status,
          )}{' '}
          · v{item.version}
        </>
      }
      onPreview={() => setPreview(item)}
      onDownload={() => void download(item)}
    />
  )
  const error = active.error ?? ended.error ?? reports.error ?? history.error ?? files.error
  return (
    <section
      className={css.root}
      aria-label={t('overview.title')}
      data-work-overview={conversation}
    >
      <div className={css.overview}>
        {(error || downloadError) && (
          <div role="alert" className={css.error}>
            {t('business.records.readError')}{' '}
            <button
              type="button"
              onClick={() => {
                setDownloadError(false)
                refresh()
              }}
            >
              {t('common.retry')}
            </button>
          </div>
        )}
        {!active.page || !ended.page || !reports.page || !history.page || !files.page ? (
          !error && <RequestStatus />
        ) : active.page.total +
            ended.page.total +
            reports.page.total +
            history.page.total +
            files.page.total ===
          0 ? (
          <div className={css.empty}>
            <p>{t('overview.empty')}</p>
          </div>
        ) : (
          <>
            <section className={css.section} aria-label={t('overview.running')}>
              <SectionHeading
                label={t('overview.running')}
                count={
                  !active.page.next
                    ? active.page.items.filter((row) => row.state === 'running').length
                    : undefined
                }
              />
              {active.page.items.length ? (
                <div className={css.workList}>
                  {active.page.items.map((task) => (
                    <TaskCard key={task.id} task={task} open={openTask} />
                  ))}
                </div>
              ) : (
                <p className={css.note}>{t('overview.noRunning')}</p>
              )}
              <MoreRows read={active} />
              {ended.page.total > 0 && (
                <details className={css.history}>
                  <summary>
                    <ChevronRight size={14} />
                    {t('overview.endedWork', { count: ended.page.total })}
                  </summary>
                  <div className={css.workList}>
                    {ended.page.items.map((task) => (
                      <TaskCard key={task.id} task={task} open={openTask} />
                    ))}
                  </div>
                  <MoreRows read={ended} />
                </details>
              )}
            </section>
            {(reports.page.total > 0 || history.page.total > 0 || files.page.total > 0) && (
              <section className={css.section} aria-label={t('overview.artifacts')}>
                <SectionHeading
                  label={t('overview.artifacts')}
                  count={reports.page.total + files.page.total}
                />
                <div className={css.artifacts}>{reports.page.items.map(card)}</div>
                <MoreRows read={reports} />
                {files.page.items.length > 0 && (
                  <div className={css.artifacts}>
                    {files.page.items.map((file) => (
                      <WorkArtifactCard
                        key={file.id}
                        label={file.title}
                        detail={t('workingFile.tree') + ' · ' + file.bytes + ' B'}
                        onPreview={() => selectFile(file)}
                        onDownload={() =>
                          downloadLink({ download: file.title, href: '/api/files/' + file.id })
                        }
                      />
                    ))}
                  </div>
                )}
                <MoreRows read={files} />
                {history.page.total > 0 && (
                  <details className={css.history}>
                    <summary>
                      <ChevronRight size={14} />
                      {t('knowledge.ui.035')} · {history.page.total}
                    </summary>
                    <div className={css.artifacts}>{history.page.items.map(card)}</div>
                    <MoreRows read={history} />
                  </details>
                )}
              </section>
            )}
          </>
        )}
        <section className={css.section} aria-label={t('overview.usage')}>
          <SectionHeading label={t('overview.usage')} />
          <ResourceCitationHistory conversation={conversation} revision={revision + retry} />
        </section>
      </div>
      {selectedFile && (
        <ArtifactPanel count={1} close={() => selectFile(undefined)}>
          <ConversationFileDetail key={selectedFile.id} selected={selectedFile} />
        </ArtifactPanel>
      )}
      {preview && (
        <ArtifactReader
          key={preview.id}
          team={preview.teamId}
          task={preview.taskId}
          version={preview.version}
          revision={revision + retry}
          expectedId={preview.id}
          fixed
          close={() => setPreview(undefined)}
        />
      )}
    </section>
  )
}
