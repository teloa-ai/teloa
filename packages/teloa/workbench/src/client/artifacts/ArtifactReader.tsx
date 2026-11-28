import { useState } from 'react'
import { useMousePress } from '../use-mouse-press.ts'
import {
  ChevronDown,
  Download,
  History,
  Info,
  MoreHorizontal,
  Paperclip,
  Pencil,
} from 'lucide-react'
import { readReportEdition, type ReportDetail, type WorkDelivery } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, scopePath, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { DetailsMenu } from './DetailsMenu.tsx'
import { ArtifactPanel } from './ArtifactPanel.tsx'
import { ArtifactPublicationPanel } from './ArtifactPublicationPanel.tsx'
import { ArtifactAssetDownload, ArtifactAssetPreview } from './ArtifactAssetPreview.tsx'
import { artifactReaderCopy } from './artifact-reader-copy.ts'
import { reportDownload } from './report-download.ts'
import { MarkdownPreview } from './knowledge-markdown.tsx'
import panelCss from './ArtifactPanel.module.css'
import css from './ArtifactReader.module.css'
import typography from './MarkdownTypography.module.css'

type Props = {
  team: string
  task: string
  version: number
  employee?: string | null
  revision?: number
  expectedId?: string
  fixed?: boolean
  edit?: (version: number) => void
}
export function ReportPreviewButton(props: Props) {
  const { team, task, version, employee, fixed } = props
  return <ReportPreview key={[team, task, version, employee, fixed].join(':')} {...props} />
}

function ReportPreview(props: Props) {
  const [open, setOpen] = useState(false)
  const press = useMousePress()
  const { t } = useI18n()
  return (
    <>
      <button
        type="button"
        data-report-preview
        aria-haspopup="dialog"
        {...press}
        onClick={() => setOpen(true)}
      >
        {t('artifact.panel.text.048')}
      </button>
      {open && <ArtifactReader {...props} close={() => setOpen(false)} />}
    </>
  )
}

export function ArtifactReader({
  team,
  task,
  version: initial,
  employee = null,
  fixed = false,
  expectedId,
  revision = 0,
  edit,
  close,
}: Props & { close: () => void }) {
  const { locale, t, dateTime } = useI18n()
  const copy = artifactReaderCopy(locale)
  const [version, setVersion] = useState(initial),
    [before, setBefore] = useState<number | null>(null)
  const [selection, select] = useState<string | null>(null),
    [drawer, setDrawer] = useState<
      'history' | 'details' | 'files' | 'advanced' | 'publication' | null
    >(null)
  const base = '/api/teams/' + team + '/assignments/' + task + '/delivery'
  const [attempt, retry] = useState(0)
  const historyRead = useBusinessRead<WorkDelivery>(
    fixed ? null : scopePath(base, employee, { before: before === null ? null : String(before) }),
    revision + attempt,
  )
  const history =
    historyRead.data?.task?.taskId === task && historyRead.data.task.teamId === team
      ? historyRead.data
      : undefined
  const detail = useBusinessRead<ReportDetail>(
    scopePath(base + '/versions/' + version, employee),
    revision + attempt,
  )
  const id =
    version === initial && expectedId
      ? expectedId
      : history?.versions.find((row) => row.version === version)?.id
  const output = readReportEdition(detail.data, task, version, id)
  const mismatch = detail.data !== undefined && !output
  const latest = fixed ? initial : history?.latestVersion
  const file = output?.files.find((f) => f.id === selection)
  const chooseVersion = (number: number) => {
    setVersion(number)
    select(null)
    setDrawer(null)
  }
  return (
    <ArtifactPanel count={fixed ? 1 : (latest ?? 0)} close={close}>
      {!output ? (
        <RequestStatus
          error={mismatch ? t('library.sourceReadFailed') : detail.error}
          retry={() => retry((n) => n + 1)}
        />
      ) : (
        <section
          className={css.reader}
          data-artifact-reader={output.id}
          data-artifact-version={version}
        >
          <header className={css.head}>
            <h3 title={output.title}>{output.title}</h3>
            <div className={css.actions}>
              {file ? (
                <ArtifactAssetDownload file={file} employee={employee} />
              ) : (
                <a {...reportDownload(task, output)}>
                  <Download size={16} />
                  {copy.download}
                </a>
              )}
              {edit && latest === version && (
                <button
                  type="button"
                  className={css.modify}
                  onClick={() => {
                    close()
                    edit(version)
                  }}
                >
                  <Pencil size={16} />
                  {copy.modify}
                </button>
              )}
              <DetailsMenu className={css.more} resetKey={output.id} closeOnSelect>
                <summary aria-label={copy.more} title={copy.more}>
                  <MoreHorizontal size={16} />
                </summary>
                <div role="menu" aria-label={copy.more}>
                  {!fixed && (
                    <button type="button" role="menuitem" onClick={() => setDrawer('history')}>
                      <History size={16} />
                      {copy.history}
                    </button>
                  )}
                  <button type="button" role="menuitem" onClick={() => setDrawer('details')}>
                    <Info size={16} />
                    {copy.details}
                  </button>
                  <button type="button" role="menuitem" onClick={() => setDrawer('files')}>
                    <Paperclip size={16} />
                    {copy.files}
                  </button>
                  <button type="button" role="menuitem" onClick={() => setDrawer('advanced')}>
                    {copy.advanced}
                  </button>
                  {!employee && (
                    <button type="button" role="menuitem" onClick={() => setDrawer('publication')}>
                      {t('artifact.publication.entry')}
                    </button>
                  )}
                </div>
              </DetailsMenu>
            </div>
          </header>
          <div className={css.meta}>
            {fixed ? (
              <span>v{version}</span>
            ) : (
              <button type="button" aria-label={copy.history} onClick={() => setDrawer('history')}>
                v{version}
                <ChevronDown size={14} />
              </button>
            )}
            <span aria-hidden="true">·</span>
            <span>
              {output.author.kind === 'owner'
                ? t('business.task.self')
                : output.author.kind === 'assistant'
                  ? t('workspaceModel.assistant')
                  : output.author.id}
            </span>
            <span aria-hidden="true">·</span>
            <time dateTime={output.createdAt}>{dateTime(new Date(output.createdAt))}</time>
            {output.files.length > 0 && (
              <button type="button" onClick={() => setDrawer('files')}>
                <Paperclip size={13} />
                {copy.fileCount(output.files.length)}
              </button>
            )}
          </div>
          {latest !== undefined && version !== latest && (
            <div className={css.notice} role="status">
              <span>{copy.oldVersion(version)}</span>
              <button type="button" onClick={() => chooseVersion(latest)}>
                {copy.latest}
              </button>
            </div>
          )}
          {output.files.length > 0 && (
            <div className={css.fileChoices} role="group" aria-label={copy.files}>
              {output.files.map((f) => (
                <button
                  type="button"
                  key={f.id}
                  aria-pressed={selection === f.id}
                  onClick={() => select(f.id)}
                >
                  {f.title}
                </button>
              ))}
              <button type="button" aria-pressed={selection === null} onClick={() => select(null)}>
                {copy.description}
              </button>
            </div>
          )}
          <div className={css.body}>
            {file ? (
              <ArtifactAssetPreview key={file.id} file={file} employee={employee} />
            ) : (
              <section
                className={[panelCss.preview, panelCss.markdown, typography.typography].join(' ')}
                aria-label={t('artifact.panel.text.048')}
              >
                <MarkdownPreview markdown={output.report.body} images={false} />
              </section>
            )}
          </div>
          {drawer && (
            <ContextDrawer
              title={drawer === 'publication' ? t('artifact.publication.entry') : copy[drawer]}
              close={() => setDrawer(null)}
            >
              {drawer === 'publication' && !employee && (
                <ArtifactPublicationPanel
                  key={output.id}
                  source={{ kind: 'report', teamId: team, taskId: task, version }}
                  title={output.title}
                  version={version}
                  files={output.files}
                />
              )}
              {drawer === 'history' && (
                <section className={panelCss.historyDrawer}>
                  {history ? (
                    <>
                      {history.versions.map((v) => (
                        <button
                          type="button"
                          key={v.id}
                          aria-current={v.version === version ? 'true' : undefined}
                          onClick={() => chooseVersion(v.version)}
                        >
                          v{v.version} · {v.title}
                        </button>
                      ))}
                      {history.nextBefore && (
                        <button type="button" onClick={() => setBefore(history.nextBefore)}>
                          {t('business.records.more')}
                        </button>
                      )}
                      {before && (
                        <button type="button" onClick={() => setBefore(null)}>
                          {t('taskCompletion.load')}
                        </button>
                      )}
                    </>
                  ) : (
                    <RequestStatus
                      error={
                        historyRead.error ??
                        (historyRead.data !== undefined
                          ? t('task.directory.responseMismatch')
                          : undefined)
                      }
                      retry={() => retry((n) => n + 1)}
                    />
                  )}
                </section>
              )}
              {drawer === 'files' && (
                <ul>
                  {output.files.map((f) => (
                    <li key={f.id}>
                      <button
                        type="button"
                        onClick={() => {
                          select(f.id)
                          setDrawer(null)
                        }}
                      >
                        {f.title}
                      </button>{' '}
                      · {f.bytes} B · SHA-256 {f.digest}
                    </li>
                  ))}
                </ul>
              )}
              {drawer === 'details' && (
                <dl>
                  <dt>{t('delivery.title')}</dt>
                  <dd>{output.title}</dd>
                  <dt>{t('delivery.versions')}</dt>
                  <dd>
                    v{output.version} · {output.id}
                  </dd>
                  <dt>
                    {t(
                      'recordVersionId' in output.report.basis
                        ? 'delivery.evidence'
                        : 'briefId' in output.report.basis
                          ? 'project.staffing.briefId'
                          : 'planWork.trigger',
                    )}
                  </dt>
                  <dd>
                    {'recordVersionId' in output.report.basis
                      ? output.report.basis.recordVersionId
                      : 'briefId' in output.report.basis
                        ? output.report.basis.briefId
                        : output.report.basis.occurrenceId}
                  </dd>
                </dl>
              )}
              {drawer === 'advanced' && (
                <>
                  <p>{t('delivery.' + output.status)}</p>
                  <ol>
                    {output.decisions.map((d, i) => (
                      <li key={i}>
                        <time>{dateTime(new Date(d.createdAt))}</time> · {d.reason}
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </ContextDrawer>
          )}
        </section>
      )}
    </ArtifactPanel>
  )
}
