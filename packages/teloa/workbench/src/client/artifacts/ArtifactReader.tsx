import { useRef, useState } from 'react'
import {
  ChevronDown,
  Download,
  History,
  Info,
  MoreHorizontal,
  Paperclip,
  Pencil,
} from 'lucide-react'
import type { ReportDetail, WorkDelivery } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, scopePath, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { DetailsMenu } from './DetailsMenu.tsx'
import { ArtifactPanel } from './ArtifactPanel.tsx'
import { ArtifactPublicationPanel } from './ArtifactPublicationPanel.tsx'
import { ArtifactAssetDownload, ArtifactAssetPreview } from './ArtifactAssetPreview.tsx'
import { artifactReaderCopy } from './artifact-reader-copy.ts'
import { MarkdownPreview } from './knowledge-markdown.tsx'
import panelCss from './ArtifactPanel.module.css'
import css from './ArtifactReader.module.css'
import typography from './MarkdownTypography.module.css'

type Props = {
  team: string
  task: string
  version: number
  employee?: string | null
  fixed?: boolean
  edit?: (version: number) => void
}
export function ReportPreviewButton(props: Props) {
  const { team, task, version, employee, fixed } = props
  return <ReportPreview key={[team, task, version, employee, fixed].join(':')} {...props} />
}

function ReportPreview(props: Props) {
  const [open, setOpen] = useState(false)
  const press = useRef<{ x: number; y: number } | null>(null)
  const { t } = useI18n()
  return (
    <>
      <button
        type="button"
        data-report-preview
        aria-haspopup="dialog"
        onPointerDown={(event) => {
          if (event.pointerType !== 'mouse' || !event.isPrimary || event.button !== 0) return
          press.current = { x: event.clientX, y: event.clientY }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          const button = event.currentTarget
          const start = press.current
          if (!start || !button.hasPointerCapture(event.pointerId)) return
          // A stationary press follows this report through a layout shift. Dragging away still cancels.
          if (event.clientX === start.x && event.clientY === start.y) return
          if (
            !button.contains(button.ownerDocument.elementFromPoint(event.clientX, event.clientY))
          ) {
            button.releasePointerCapture(event.pointerId)
          }
        }}
        onLostPointerCapture={() => {
          press.current = null
        }}
        onClick={() => setOpen(true)}
      >
        {t('artifact.panel.text.048')}
      </button>
      {open && <ArtifactReader {...props} close={() => setOpen(false)} />}
    </>
  )
}

function ArtifactReader({
  team,
  task,
  version: initial,
  employee = null,
  fixed = false,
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
  const history = useBusinessRead<WorkDelivery>(
    fixed ? null : scopePath(base, employee, { before: before === null ? null : String(before) }),
  )
  const detail = useBusinessRead<ReportDetail>(scopePath(base + '/versions/' + version, employee))
  const output = detail.data
  const latest = fixed ? initial : history.data?.latestVersion
  const file = output?.files.find((f) => f.id === selection)
  const chooseVersion = (number: number) => {
    setVersion(number)
    select(null)
    setDrawer(null)
  }
  const markdown = output ? '# ' + output.title + '\n\n' + output.report.body + '\n' : ''
  return (
    <ArtifactPanel count={fixed ? 1 : (latest ?? 0)} close={close}>
      {!output ? (
        <RequestStatus error={detail.error} />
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
                <a
                  download={'teloa-' + task + '-v' + version + '.md'}
                  href={'data:text/markdown;charset=utf-8,' + encodeURIComponent(markdown)}
                >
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
                  {history.data ? (
                    <>
                      {history.data.versions.map((v) => (
                        <button
                          type="button"
                          key={v.id}
                          aria-current={v.version === version ? 'true' : undefined}
                          onClick={() => chooseVersion(v.version)}
                        >
                          v{v.version} · {v.title}
                        </button>
                      ))}
                      {history.data.nextBefore && (
                        <button type="button" onClick={() => setBefore(history.data!.nextBefore)}>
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
                    <RequestStatus error={history.error} />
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
