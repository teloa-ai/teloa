import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Share2 } from 'lucide-react'
import type { BusinessDashboardPage, DashboardShareSnapshot } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import {
  displayedTarget,
  latestTarget,
  readSnapshot,
  type DashboardTarget,
} from './dashboard-share-api.ts'
import {
  dashboardShareCsv,
  dashboardShareEdition,
  dashboardShareFilename,
  downloadDashboardShare,
} from './dashboard-share-files.ts'
import { DashboardShareImageError, dashboardSharePng } from './dashboard-share-image.ts'
import { DashboardShareGroup } from './DashboardShareGroup.tsx'
import css from './BusinessDashboardShare.module.css'

type Preview = (board: BusinessDashboardPage) => ReactNode
type Capture = { target: DashboardTarget; snapshot: DashboardShareSnapshot }
type Format = 'png' | 'csv'
export function BusinessDashboardShareButton({
  page,
  team,
  name,
  employee,
  scope,
  path,
  renderPreview,
}: {
  page: BusinessDashboardPage
  team: string
  name: string
  employee: string | null
  scope: string
  path: string
  renderPreview: Preview
}) {
  const { t } = useI18n(),
    [target, setTarget] = useState<DashboardTarget | null>(null)
  const last = useRef<DashboardTarget | null>(null)
  function open() {
    const next = displayedTarget(page, team, employee),
      previous = last.current
    const chosen =
      previous &&
      previous.boardDigest === next.boardDigest &&
      previous.team === team &&
      previous.employee === employee
        ? previous
        : next
    last.current = chosen
    setTarget(chosen)
  }
  return (
    <>
      <button
        type="button"
        title={t('dashboardShare.title')}
        aria-label={t('dashboardShare.title')}
        onClick={open}
      >
        <Share2 size={15} />
      </button>
      {target && (
        <DashboardShareDialog
          target={target}
          path={path}
          teamName={name}
          scope={scope}
          renderPreview={renderPreview}
          close={() => setTarget(null)}
        />
      )}
    </>
  )
}

function exportError(reason: unknown) {
  if (reason instanceof DashboardShareImageError) {
    if (reason.code === 'not-ready') return 'dashboardShare.notReady'
    if (reason.code === 'too-large') return 'dashboardShare.limit'
    return 'dashboardShare.imageFailed'
  }
  if (reason instanceof Error && reason.message === 'teloa/dashboard-share-limit')
    return 'dashboardShare.limit'
  return 'dashboardShare.readFailed'
}

function DashboardShareDialog({
  target,
  path,
  teamName,
  scope,
  renderPreview,
  close,
}: {
  target: DashboardTarget
  path: string
  teamName: string
  scope: string
  renderPreview: Preview
  close: () => void
}) {
  const { t, dateTime } = useI18n(),
    preview = useRef<HTMLDivElement | null>(null)
  const [capture, setCapture] = useState<Capture | null>(null),
    [attempt, reload] = useState(0)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<ReturnType<typeof exportError> | null>(null),
    [downloaded, setDownloaded] = useState(false)
  const work = useRef<AbortController | null>(null)
  useEffect(() => {
    const read = new AbortController()
    setCapture(null)
    setError(null)
    setDownloaded(false)
    async function open() {
      const next = attempt ? await latestTarget(path, target, read.signal) : target
      const snapshot = await readSnapshot(next, read.signal)
      if (!read.signal.aborted) setCapture({ target: next, snapshot })
    }
    void open().catch(() => {
      if (!read.signal.aborted) setError('dashboardShare.readFailed')
    })
    return () => {
      read.abort()
      work.current?.abort()
    }
  }, [target, path, attempt])
  async function verify(signal: AbortSignal) {
    if (!capture || (await readSnapshot(capture.target, signal)).digest !== capture.snapshot.digest)
      throw Error('dashboard_share_changed')
  }
  async function file(kind: Format) {
    if (!capture || !preview.current) throw new DashboardShareImageError('not-ready')
    const { snapshot } = capture
    const blob =
      kind === 'csv'
        ? dashboardShareCsv(snapshot)
        : await dashboardSharePng(preview.current, {
            title: snapshot.board.title,
            scope: teamName,
            version: dashboardShareEdition(snapshot.board),
            timeRange: t(
              'business.dashboards.range.' + (snapshot.board.timeRange?.selected ?? 'all'),
            ),
            capturedAt: dateTime(new Date(snapshot.capturedAt), {
              dateStyle: 'medium',
              timeStyle: 'medium',
            }),
          })
    return new File([blob], dashboardShareFilename(snapshot, kind), {
      type: kind === 'png' ? 'image/png' : 'text/csv',
    })
  }
  async function download(kind: Format) {
    if (!capture || work.current) return
    const controller = new AbortController()
    work.current = controller
    setBusy(true)
    setError(null)
    setDownloaded(false)
    try {
      await verify(controller.signal)
      const value = await file(kind)
      if (!controller.signal.aborted) {
        downloadDashboardShare(value, value.name)
        setDownloaded(true)
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        const message = exportError(reason)
        if (message === 'dashboardShare.readFailed') setCapture(null)
        setError(message)
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false)
      if (work.current === controller) work.current = null
    }
  }
  const snapshot = capture?.snapshot
  return (
    <ContextDrawer padded title={t('dashboardShare.title')} close={close}>
      <div className={css.body}>
        {error && <p role="alert">{t(error)}</p>}
        {!snapshot && !error && <p role="status">{t('dashboardShare.loading')}</p>}
        {snapshot && (
          <>
            <h3>{snapshot.board.title}</h3>
            <p className={css.meta}>
              {teamName} · {dashboardShareEdition(snapshot.board)}
              <br />
              {t(
                'business.dashboards.range.' + (snapshot.board.timeRange?.selected ?? 'all'),
              )} ·{' '}
              {dateTime(new Date(snapshot.capturedAt), {
                dateStyle: 'medium',
                timeStyle: 'medium',
              })}
            </p>
            <p className={css.hint}>{t('dashboardShare.boundary')}</p>
            <div className={css.exports}>
              <button type="button" disabled={busy} onClick={() => void download('png')}>
                {t('dashboardShare.png')}
              </button>
              <button
                type="button"
                disabled={busy || snapshot.raw.state !== 'ready'}
                onClick={() => void download('csv')}
              >
                {t('dashboardShare.csv')}
              </button>
            </div>
            <p className={css.hint}>
              {t(
                snapshot.raw.state === 'ready'
                  ? 'dashboardShare.csvSafety'
                  : 'dashboardShare.limit',
              )}
            </p>
            <div
              ref={(node) => {
                preview.current = node
                if (node) node.inert = true
              }}
              className={css.preview}
              aria-hidden="true"
            >
              {renderPreview(snapshot.board)}
            </div>
          </>
        )}
        {downloaded && <p role="status">{t('dashboardShare.generated')}</p>}
        {!target.employee && (
          <DashboardShareGroup
            scope={scope}
            target={target}
            snapshot={snapshot}
            teamName={teamName}
            makeFile={file}
            verify={verify}
          />
        )}
        {(error || snapshot) && (
          <button
            type="button"
            className={css.reload}
            disabled={busy}
            onClick={() => reload((n) => n + 1)}
          >
            {t('dashboardShare.reload')}
          </button>
        )}
      </div>
    </ContextDrawer>
  )
}
