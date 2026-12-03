import { materialChoiceLabel } from '../library/material-choice-label.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import type { ProjectDetail, ProjectMaterialItem, ProjectMaterialContent } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import { useProjectMaterialChange } from './use-project-material-change.tsx'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { checkedBody } from '../library/checked-body.ts'
import { openDialog } from '../dialog-focus.ts'
import { useDialogDismiss } from '../use-dialog-dismiss.ts'
import { projectLink, useProjectRoute } from './route.ts'
import css from './ProjectWorkspace.module.css'

function ProjectMaterialPicker({
  project,
  write,
  revision,
  refresh,
  close,
}: Props & { close: () => void; write: ReturnType<typeof useProjectMaterialChange> }) {
  const { t } = useI18n(),
    dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null)
  const [base, setBase] = useState(project.revision),
    [q, setQ] = useState('')
  const [chosen, choose] = useState<(ProjectMaterialItem & { label: string })[]>([])
  const path = '/api/projects/' + project.id + '/materials'
  const candidates = useDirectoryPages<ProjectMaterialItem>(
    path + '/candidates?' + new URLSearchParams({ q }),
    revision,
  )
  const dismiss = useDialogDismiss(close, !write.busy)
  useEffect(() => openDialog(dialog.current, input.current), [])
  return (
    <dialog ref={dialog} className={css.dialog} aria-label={t('project.add')} {...dismiss}>
      <form
        className={css.form}
        onSubmit={(e) => {
          e.preventDefault()
          if (!chosen.length || write.blocked || project.revision !== base) return
          const editions = chosen.map(({ documentId, version, digest }) => ({
            documentId,
            version,
            digest,
          }))
          write.start(
            base,
            { kind: 'add', editions },
            chosen.map((item) => item.label),
          )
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
            disabled={write.blocked}
            maxLength={240}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        {write.feedback}
        {candidates.error && <RequestStatus error={candidates.error} retry={refresh} />}
        {base !== project.revision && !write.blocked && (
          <p role="alert">
            {t('project.context.stale')}{' '}
            <button
              type="button"
              onClick={() => {
                setBase(project.revision)
                choose([])
                refresh()
              }}
            >
              {t('project.refresh')}
            </button>
          </p>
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
                  disabled={
                    write.blocked ||
                    (!chosen.some((item) => item.id === row.id) && chosen.length >= 100)
                  }
                  checked={chosen.some((i) => i.id === row.id)}
                  onChange={(e) =>
                    choose((items) =>
                      e.target.checked
                        ? [
                            ...items,
                            { ...row, label: materialChoiceLabel(row, candidates.page!.items) },
                          ]
                        : items.filter((i) => i.id !== row.id),
                    )
                  }
                />
                <span>{materialChoiceLabel(row, candidates.page!.items)}</span>
              </label>
            ))
          )}
        </div>
        {candidates.page?.next && (
          <button
            type="button"
            disabled={write.blocked || candidates.loadingMore}
            onClick={() => void candidates.more()}
          >
            {t('project.overview.loadMore')}
          </button>
        )}
        <footer>
          <button type="button" disabled={write.busy} onClick={close}>
            {t(write.blocked ? 'project.dialog.close' : 'task.form.cancel')}
          </button>
          <button
            type="submit"
            className={css.primary}
            disabled={write.blocked || !chosen.length || base !== project.revision}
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
  const list = useDirectoryPages<ProjectMaterialItem>(
    path + '?revision=' + project.revision,
    revision,
    { preserveVisibleRange: true },
  )
  const read = useBusinessRead<ProjectMaterialContent>(
    route.material ? path + '/' + encodeURIComponent(route.material) : null,
    revision,
  )
  const edition = useMemo(() => {
    const row = read.data
    if (row?.projectId === project.id && row.shareId === route.material && checkedBody(row))
      return row
  }, [project.id, read.data, route.material])
  const readError =
    read.error ??
    (read.data !== undefined && !edition ? t('task.directory.responseMismatch') : undefined)
  const write = useProjectMaterialChange(project, scope, () => {
    pick(false)
    refresh()
  })
  const archived = project.state === 'archived'
  return (
    <section className={css.relationSection} aria-label={t('project.resources')}>
      <header>
        <h3>{t('project.resources')}</h3>
        <span>{!list.error && list.page?.total}</span>
        {!archived && (
          <button type="button" disabled={write.blocked} onClick={() => pick(true)}>
            <Plus size={16} />
            {t('project.add')}
          </button>
        )}
      </header>
      {(!picking || archived) && write.feedback}
      {list.error || !list.page ? (
        <RequestStatus error={list.error} retry={refresh} />
      ) : list.page.items.length ? (
        <ul>
          {list.page.items.map((item) => (
            <li key={item.id} data-project-material={item.id}>
              <a
                className={css.itemOpen}
                href={projectLink(
                  project.id,
                  route.team,
                  item.id,
                  route.archivedChats,
                  route.filters,
                )}
              >
                {materialChoiceLabel(item, list.page!.items)}
              </a>
              {!archived && (
                <label>
                  <input
                    type="checkbox"
                    checked={item.searchable}
                    disabled={write.blocked}
                    onChange={(e) =>
                      write.start(
                        project.revision,
                        {
                          kind: 'search',
                          shareId: item.id,
                          enabled: e.target.checked,
                        },
                        [materialChoiceLabel(item, list.page!.items)],
                      )
                    }
                  />
                  {t('project.searchEdition')}
                </label>
              )}
              {!archived && (
                <button
                  type="button"
                  disabled={write.blocked}
                  aria-label={t('project.removeNamed', {
                    name: item.title + ' · v' + item.version,
                  })}
                  onClick={() =>
                    write.start(project.revision, { kind: 'remove', shareId: item.id }, [
                      materialChoiceLabel(item, list.page!.items),
                    ])
                  }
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
      {!list.error && list.page?.next && (
        <button
          type="button"
          disabled={!list.fresh || list.loadingMore}
          onClick={() => void list.more()}
        >
          {t('project.overview.loadMore')}
        </button>
      )}
      {picking && !archived && (
        <ProjectMaterialPicker {...props} write={write} close={() => pick(false)} />
      )}
      {route.material && (
        <ContextDrawer
          compact={false}
          title={edition ? edition.title + ' · v' + edition.version : t('project.resources')}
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
          {edition ? (
            edition.format === 'markdown' ? (
              <MarkdownPreview markdown={edition.body} images={false} />
            ) : (
              <pre>{edition.body}</pre>
            )
          ) : (
            <RequestStatus error={readError} />
          )}
          {readError && (
            <button type="button" onClick={refresh}>
              {t('project.refresh')}
            </button>
          )}
        </ContextDrawer>
      )}
    </section>
  )
}
