import { optionLabel } from '../display/option-label.ts'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { ProjectDirectory, ProjectMemoryShare } from '@teloa/protocol'
import { RequestStatus } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { useSurfacePress } from '../use-surface-press.ts'
import { useDirectoryPages } from '../work/directory-data.ts'
import { ProjectMemorySummary } from './MemoryEntry.tsx'
import { useMemoryVersion } from './use-memory-version.ts'
import css from '../projects/ProjectContextPanel.module.css'

type Pinned = { id: string; version: number }
type Properties = { project: string; session: string; revision: number; refresh: () => void }

export function ShareMemoryForm({
  project,
  session,
  revision,
  entry,
  close,
  refresh,
}: Properties & {
  entry: Pinned
  close: () => void
}) {
  const { t } = useI18n()
  const [target, setTarget] = useState('')
  const targets = useDirectoryPages<ProjectDirectory['items'][number]>('/api/projects', revision, {
    preserveVisibleRange: true,
  })
  const choices = targets.fresh
    ? targets.page?.items.filter((p) => p.id !== project && p.state !== 'archived')
    : undefined
  const current = useMemoryVersion(
    { kind: 'project', id: project },
    entry.id,
    entry.version,
    revision,
  )
  const write = useWorkbenchWrite(session, 'memory')
  const targetAvailable = choices?.some((p) => p.id === target)
  const allowed = !!current.data && targetAvailable
  const press = useSurfacePress<HTMLFormElement>(
    [session, project, entry.id, entry.version, target].join('/'),
  )
  useEffect(() => {
    if (current.error || targets.error || (target && targetAvailable === false)) press.clear()
  }, [current.error, targets.error, target, targetAvailable, press])
  async function share() {
    if (!allowed) return
    const saved = await write.send(
      '/api/memories/project/' + project + '/' + entry.id + '/shares',
      { targetProjectId: target, version: entry.version },
    )
    if (saved) {
      close()
      refresh()
    }
  }
  return (
    <form
      {...press.surface}
      className={css.form}
      aria-label={t('project.memory.share')}
      onSubmit={(e) => {
        e.preventDefault()
        void share()
      }}
    >
      {current.data ? (
        <h3>
          {t('project.memory.share')} · {current.data.title} · v{entry.version}
        </h3>
      ) : (
        <RequestStatus error={current.error} retry={current.retry} />
      )}
      <p>{t('project.memory.fixed')}</p>
      <label>
        {t('project.memory.target')}
        <select
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          disabled={write.busy || !choices}
          required
        >
          <option value="">{t('project.memory.choose')}</option>
          {choices?.map((p) => (
            <option key={p.id} value={p.id}>
              {optionLabel(
                p,
                choices,
                (row) => row.title,
                (row) => row.id,
              )}
            </option>
          ))}
        </select>
      </label>
      {targets.page?.next && (
        <button
          type="button"
          onClick={() => void targets.more()}
          disabled={!targets.fresh || targets.loadingMore}
        >
          {t('plan.directory.more')}
        </button>
      )}
      {targets.error && <RequestStatus error={targets.error} />}
      {write.error && <p role="alert">{write.error}</p>}
      <footer>
        <button type="button" disabled={write.busy} onClick={close}>
          {t('readState.back')}
        </button>
        <button
          type="submit"
          disabled={!allowed || write.busy}
          onPointerDown={(event) => {
            if (allowed && !write.busy) press.begin(event, () => void share())
          }}
        >
          {t('project.memory.share')}
        </button>
      </footer>
    </form>
  )
}

type Comparison = { id: string; fixed: number; latest: number }
export function ProjectMemoryShares({
  project,
  session,
  revision,
  refresh,
  archived,
  blockChanges,
  children,
}: Properties & { archived: boolean; blockChanges: boolean; children: ReactNode }) {
  const { t } = useI18n(),
    root = '/api/projects/' + project + '/memory-shares'
  const listing = useDirectoryPages<ProjectMemoryShare>(root, revision, {
    preserveVisibleRange: true,
    cursorParameter: 'after',
  })
  const rows = listing.fresh ? listing.page?.items : undefined
  const [expanded, setExpanded] = useState<string[]>([])
  const [comparison, setComparison] = useState<Comparison | null>(null)
  const incoming = rows?.find((r) => r.id === comparison?.id)
  const write = useWorkbenchWrite(session, 'memory')
  const withdrawal = useSurfacePress(session + ':' + root + ':' + blockChanges)
  const region = withdrawal.surface.ref
  const returnTo = useRef<string | null>(null)
  const compared = useRef<HTMLElement>(null)
  const canCompare =
    !!incoming?.entry &&
    incoming.direction === 'incoming' &&
    !!incoming.relatedProject &&
    incoming.version === comparison?.fixed &&
    incoming.latestVersion === comparison?.latest
  const latest = useMemoryVersion(
    canCompare ? { kind: 'project', id: incoming.relatedProject!.id } : null,
    incoming?.entry?.id,
    comparison?.latest,
    revision,
  )
  useEffect(() => {
    if (comparison) compared.current?.focus()
  }, [comparison])
  useEffect(() => {
    if (!comparison && rows && returnTo.current) {
      const details = region.current?.querySelector<HTMLDetailsElement>(
        '[data-share-id="' + returnTo.current + '"]',
      )
      const control =
        details?.querySelector<HTMLElement>('[data-compare-share]') ??
        details?.querySelector('summary')
      control?.focus()
      returnTo.current = null
    }
  }, [comparison, rows])
  function closeCompare() {
    setComparison(null)
  }
  async function change(share: ProjectMemoryShare, action: 'adopt' | 'withdraw') {
    if (blockChanges) return
    if (
      action === 'adopt' &&
      (archived || !comparison || !canCompare || latest.data?.version !== comparison.latest)
    )
      return
    const saved = await write.send(root + '/' + share.id + '/changes', {
      action,
      expectedVersion: share.version,
      ...(action === 'adopt' ? { version: comparison!.latest } : {}),
    })
    if (saved) {
      if (action === 'adopt') closeCompare()
      refresh()
    }
  }
  return (
    <>
      <div className={css.savedContext} hidden={!!comparison}>
        {children}
      </div>
      {(comparison || !!listing.page?.items.length || !!listing.error) && (
        <section
          className={comparison ? undefined : css.contextSection}
          aria-label={t('project.memory.shares')}
          {...withdrawal.surface}
          onPointerUp={(event) => {
            if (listing.error || comparison) withdrawal.clear()
            withdrawal.surface.onPointerUp(event)
          }}
        >
          {!comparison && <h3>{t('project.memory.shares')}</h3>}
          {write.error && <p role="alert">{write.error}</p>}
          {listing.error && <RequestStatus error={listing.error} />}
          {comparison ? (
            <section
              className={css.comparison}
              role="region"
              ref={compared}
              tabIndex={-1}
              aria-label={t('project.memory.compare')}
            >
              <header>
                <button type="button" aria-label={t('readState.back')} onClick={closeCompare}>
                  <ArrowLeft size={16} />
                </button>
                <h3>{incoming?.entry?.title}</h3>
              </header>
              {canCompare && latest.data ? (
                <>
                  <div className={css.comparisonReader}>
                    <div className={css.comparisonColumns}>
                      <section>
                        <h3>
                          {t('project.memory.current')} · v{incoming.version}
                        </h3>
                        <p className={css.body}>{incoming.entry!.body}</p>
                      </section>
                      <section>
                        <h3>
                          {t('project.memory.latest')} · v{latest.data.version}
                        </h3>
                        <p className={css.body}>{latest.data.body}</p>
                      </section>
                    </div>
                  </div>
                  <footer>
                    <button
                      type="button"
                      onClick={() => void change(incoming, 'adopt')}
                      disabled={write.busy || archived || blockChanges}
                    >
                      {t('project.memory.adopt')}
                    </button>
                  </footer>
                </>
              ) : rows && !canCompare ? (
                <p role="status">{t('project.context.stale')}</p>
              ) : (
                <RequestStatus error={latest.error} retry={latest.retry} />
              )}
            </section>
          ) : (
            rows?.map((share) => (
              <details
                key={share.id}
                data-share-id={share.id}
                className={css.entry}
                open={expanded.includes(share.id)}
              >
                <ProjectMemorySummary
                  onActivate={() =>
                    setExpanded((ids) =>
                      ids.includes(share.id)
                        ? ids.filter((id) => id !== share.id)
                        : [...ids, share.id],
                    )
                  }
                >
                  <strong>
                    {share.entry?.title ??
                      t(
                        share.status === 'withdrawn'
                          ? 'project.memory.revoked'
                          : 'project.memory.unavailable',
                      )}
                  </strong>
                  <small>
                    v{share.version} ·{' '}
                    {t(
                      share.latestVersion
                        ? 'project.memory.newVersion'
                        : share.status === 'active'
                          ? 'project.context.active'
                          : share.status === 'withdrawn'
                            ? 'project.memory.revoked'
                            : 'project.memory.unavailable',
                    )}
                  </small>
                </ProjectMemorySummary>
                {share.relatedProject && (
                  <p>
                    {t(
                      share.direction === 'incoming'
                        ? 'project.memory.incoming'
                        : 'project.memory.outgoing',
                    )}{' '}
                    · {share.relatedProject.title}
                  </p>
                )}
                {share.entry && <p className={css.body}>{share.entry.body}</p>}
                {share.latestVersion && (
                  <p className={css.hint}>
                    {t('project.memory.newVersion')} · v{share.latestVersion}
                    {share.direction === 'incoming' && !archived && (
                      <button
                        type="button"
                        data-compare-share
                        disabled={blockChanges}
                        onClick={() => {
                          returnTo.current = share.id
                          setComparison({
                            id: share.id,
                            fixed: share.version,
                            latest: share.latestVersion!,
                          })
                        }}
                      >
                        {t('project.memory.compare')}
                      </button>
                    )}
                  </p>
                )}
                {share.status !== 'withdrawn' && (
                  <button
                    type="button"
                    disabled={write.busy || blockChanges}
                    onPointerDown={(event) => {
                      if (!write.busy && !blockChanges)
                        withdrawal.begin(event, () => void change(share, 'withdraw'))
                    }}
                    onClick={() => void change(share, 'withdraw')}
                  >
                    {t('project.memory.revoke')}
                  </button>
                )}
              </details>
            ))
          )}
          {!comparison && listing.page?.next && (
            <button
              type="button"
              disabled={!listing.fresh || listing.loadingMore}
              onClick={() => void listing.more()}
            >
              {t('plan.directory.more')}
            </button>
          )}
        </section>
      )}
    </>
  )
}
