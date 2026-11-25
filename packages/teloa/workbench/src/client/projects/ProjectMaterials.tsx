import { useEffect, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import type { ProjectDetail, ProjectMaterialItem, MaterialVersion } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { openDialog } from '../dialog-focus.ts'
import { useDialogDismiss } from '../use-dialog-dismiss.ts'
import { projectLink, useProjectRoute } from './route.ts'
import css from './ProjectWorkspace.module.css'

function ProjectMaterialPicker({
  project,
  scope,
  revision,
  refresh,
  close,
}: Props & { close: () => void }) {
  const { t } = useI18n(),
    dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null)
  const [base, setBase] = useState(project.revision),
    [q, setQ] = useState('')
  const [chosen, choose] = useState<ProjectMaterialItem[]>([])
  const path = '/api/projects/' + project.id + '/materials'
  const candidates = useDirectoryPages<ProjectMaterialItem>(
    path + '/candidates?' + new URLSearchParams({ q }),
    revision,
  )
  const write = useWorkbenchWrite(scope, 'project'),
    dismiss = useDialogDismiss(close, !write.busy)
  useEffect(() => openDialog(dialog.current, input.current), [])
  function retry() {
    refresh()
    if (write.status === 409) {
      setBase(project.revision)
      choose([])
      write.clearError()
    }
  }
  return (
    <dialog ref={dialog} className={css.dialog} aria-label={t('project.add')} {...dismiss}>
      <form
        className={css.form}
        onSubmit={async (e) => {
          e.preventDefault()
          if (!chosen.length || write.busy) return
          const editions = chosen.map(({ documentId, version, digest }) => ({
            documentId,
            version,
            digest,
          }))
          if (
            await write.send(path, { expectedRevision: base, change: { kind: 'add', editions } })
          ) {
            close()
            refresh()
          }
        }}
      >
        <header>
          <h2>{t('project.add')}</h2>
          <button
            type="button"
            disabled={write.busy}
            onClick={close}
            aria-label={t('project.dialog.close')}
          >
            <X size={16} />
          </button>
        </header>
        <p>{t('project.sharedEditions')}</p>
        <label>
          {t('project.relationType')}
          <select value="resource" disabled>
            <option value="resource">{t('project.resources')}</option>
          </select>
        </label>
        <label>
          {t('project.search')}
          <input
            ref={input}
            value={q}
            disabled={write.busy}
            maxLength={240}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        {(write.error || candidates.error) && (
          <div role="alert">
            {write.error || candidates.error}{' '}
            <button type="button" disabled={write.busy} onClick={retry}>
              {t('project.refresh')}
            </button>
          </div>
        )}
        <div className={css.candidates} aria-busy={!candidates.page && !candidates.error}>
          {!candidates.page && !candidates.error ? (
            <p role="status">{t('project.loading')}</p>
          ) : candidates.page && !candidates.page.items.length ? (
            <p>{t('project.noCandidates')}</p>
          ) : (
            candidates.page?.items.map((row) => (
              <label className={css.check} key={row.id}>
                <input
                  type="checkbox"
                  disabled={write.busy}
                  checked={chosen.some((i) => i.id === row.id)}
                  onChange={(e) =>
                    choose((items) =>
                      e.target.checked ? [...items, row] : items.filter((i) => i.id !== row.id),
                    )
                  }
                />
                <span>
                  {row.title} · v{row.version} · {row.digest.slice(0, 8)}
                </span>
              </label>
            ))
          )}
        </div>
        {candidates.page?.next && (
          <button
            type="button"
            disabled={write.busy || candidates.loadingMore}
            onClick={() => void candidates.more()}
          >
            {t('project.overview.loadMore')}
          </button>
        )}
        <footer>
          <button type="button" disabled={write.busy} onClick={close}>
            {t('task.form.cancel')}
          </button>
          <button
            type="submit"
            className={css.primary}
            disabled={write.busy || !chosen.length || write.status === 409}
          >
            {t('project.addSelected', { count: chosen.length })}
          </button>
        </footer>
      </form>
    </dialog>
  )
}

type Props = { project: ProjectDetail; scope: string; revision: number; refresh: () => void }
export function ProjectMaterials(props: Props) {
  const { project, scope, revision, refresh } = props
  const { t } = useI18n(),
    route = useProjectRoute(),
    [picking, pick] = useState(false)
  const path = '/api/projects/' + project.id + '/materials'
  const list = useDirectoryPages<ProjectMaterialItem>(path, revision, {
    preserveVisibleRange: true,
  })
  const read = useBusinessRead<MaterialVersion & { body: string }>(
    route.material ? path + '/' + encodeURIComponent(route.material) : null,
    revision,
  )
  const write = useWorkbenchWrite(scope, 'project')
  const archived = project.state === 'archived'
  return (
    <section className={css.relationSection} aria-label={t('project.resources')}>
      <header>
        <h3>{t('project.resources')}</h3>
        <span>{list.fresh && list.page?.total}</span>
        {!archived && (
          <button type="button" onClick={() => pick(true)}>
            <Plus size={16} />
            {t('project.add')}
          </button>
        )}
      </header>
      {write.error && <p role="alert">{write.error}</p>}
      {list.error || !list.fresh || !list.page ? (
        <RequestStatus error={list.error} />
      ) : list.page.items.length ? (
        <ul>
          {list.page.items.map((item) => (
            <li key={item.id} data-project-material={item.id}>
              <a
                aria-describedby={'edition-' + item.id}
                className={css.itemOpen}
                href={projectLink(
                  project.id,
                  route.team,
                  item.id,
                  route.archivedChats,
                  route.filters,
                )}
              >
                {item.title} · v{item.version}
              </a>
              <small id={'edition-' + item.id}>{item.digest.slice(0, 8)}</small>
              {!archived && (
                <label>
                  <input
                    type="checkbox"
                    checked={item.searchable}
                    disabled={write.busy}
                    onChange={async (e) => {
                      await write.send(path, {
                        expectedRevision: project.revision,
                        change: { kind: 'search', shareId: item.id, enabled: e.target.checked },
                      })
                      refresh()
                    }}
                  />
                  {t('project.searchEdition')}
                </label>
              )}
              {!archived && (
                <button
                  type="button"
                  disabled={write.busy}
                  aria-label={t('project.removeNamed', {
                    name: item.title + ' · v' + item.version,
                  })}
                  onClick={async () => {
                    await write.send(path, {
                      expectedRevision: project.revision,
                      change: { kind: 'remove', shareId: item.id },
                    })
                    refresh()
                  }}
                >
                  {t('project.remove')}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className={css.muted}>{t('project.noneLinked')}</p>
      )}
      {list.page?.next && (
        <button type="button" disabled={list.loadingMore} onClick={() => void list.more()}>
          {t('project.overview.loadMore')}
        </button>
      )}
      {picking && !archived && <ProjectMaterialPicker {...props} close={() => pick(false)} />}
      {route.material && (
        <ContextDrawer
          compact={false}
          title={read.data ? read.data.title + ' · v' + read.data.version : t('project.resources')}
          close={() => {
            location.hash = projectLink(
              project.id,
              route.team,
              null,
              route.archivedChats,
              route.filters,
            )
          }}
          padded
        >
          {read.data ? (
            read.data.format === 'markdown' ? (
              <MarkdownPreview markdown={read.data.body} images={false} />
            ) : (
              <pre>{read.data.body}</pre>
            )
          ) : (
            <RequestStatus error={read.error} />
          )}
          {read.error && (
            <button type="button" onClick={refresh}>
              {t('project.refresh')}
            </button>
          )}
        </ContextDrawer>
      )}
    </section>
  )
}
