import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BookOpen } from 'lucide-react'
import { z } from 'zod'
import type { ProjectBackground, ProjectDetail } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { ProjectRules } from './ProjectRules.tsx'
import { ProjectMemoryShares } from '../memory/ProjectMemoryShares.tsx'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import css from './ProjectContextPanel.module.css'

const backgroundDraft = z.strictObject({
  expectedVersion: z.int().nonnegative(),
  body: z.string().max(16000),
  requestId: z.uuid().optional(),
})

/** The original project context drawer keeps an unsent brief and its save receipt with this project. */
export function ProjectBackgroundPanel({
  project,
  scope,
  revision,
  refresh,
  children,
}: {
  project: ProjectDetail
  scope: string
  revision: number
  refresh: () => void
  children: (blockMemoryChanges: boolean) => ReactNode
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<number>()
  const [editingRule, setEditingRule] = useState(false)
  const mounted = useRef(false)
  const lock = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const storage = usePendingCommand(
    'teloa:project-background:' + scope + ':' + project.id,
    backgroundDraft,
  )
  const draft = storage.pending === 'damaged' ? null : storage.pending
  const path = '/api/projects/' + project.id + '/background'
  const read = useBusinessRead<ProjectBackground>(open ? path : null, revision, true)
  const current = read.data?.projectId === project.id ? read.data : undefined
  const readError =
    read.error ??
    (read.data !== undefined && !current ? t('task.directory.responseMismatch') : undefined)
  const stale = !!draft && !!current && draft.expectedVersion !== current.version
  const archived = project.state === 'archived'
  const blockMemoryChanges = Boolean(storage.pending) || busy || editingRule

  async function submit(recover: boolean) {
    if (
      lock.current ||
      !draft ||
      (recover ? !draft.requestId : !!draft.requestId || stale || archived)
    )
      return
    const requestId = draft.requestId ?? crypto.randomUUID()
    if (!recover && !storage.remember({ ...draft, requestId })) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const result = recover
        ? await teamRequest<ProjectBackground>(path + '/requests/' + requestId)
        : await teamRequest<ProjectBackground>(path, 'POST', {
            expectedVersion: draft.expectedVersion,
            body: draft.body,
            requestId,
          })
      if (!mounted.current) return
      if (
        result.projectId !== project.id ||
        result.version !== draft.expectedVersion + 1 ||
        result.body !== draft.body.trim()
      )
        throw Error(t('error.invalidInput'))
      if (storage.remember(null)) setSaved(result.version)
      refresh()
    } catch (cause) {
      if (!mounted.current) return
      if (
        cause instanceof TeamRequestError &&
        (recover ? cause.status === 404 : [400, 403, 404, 409, 413, 422].includes(cause.status))
      ) {
        storage.remember({ expectedVersion: draft.expectedVersion, body: draft.body })
        refresh()
      }
      setError(cause instanceof Error ? cause.message : t('error.invalidInput'))
    } finally {
      lock.current = false
      if (mounted.current) setBusy(false)
    }
  }
  function discard() {
    if (busy || draft?.requestId) return
    storage.remember(null)
    setError('')
    setSaved(undefined)
  }
  return (
    <>
      <ToolbarIconButton
        label={t('project.context.title')}
        icon={BookOpen}
        onClick={() => setOpen(true)}
      />
      {open && (
        <ContextDrawer
          title={t('project.context.title')}
          close={() => setOpen(false)}
          canClose={!busy}
          className={css.drawer!}
        >
          <div className={css.panel}>
            <p className={css.hint}>{t('project.context.audience')}</p>
            <button type="button" disabled={busy} onClick={refresh}>
              {t('project.refresh')}
            </button>
            {error && <p role="alert">{error}</p>}
            {storage.storageError && <p role="alert">{t(storage.storageError)}</p>}
            {storage.pending === 'damaged' && (
              <p role="alert">
                {t('error.invalidInput')} <button onClick={discard}>{t('recovery.discard')}</button>
              </p>
            )}
            {!current ? (
              <RequestStatus error={readError} />
            ) : (
              <ProjectMemoryShares
                project={project.id}
                session={scope}
                revision={revision}
                refresh={refresh}
                archived={archived}
                blockChanges={blockMemoryChanges}
              >
                {saved !== undefined && (
                  <p role="status">
                    {t('project.context.saved')} · v{saved}
                  </p>
                )}
                {draft?.requestId ? (
                  <p className={css.notice} role="status">
                    {t('attention.review')}{' '}
                    <button disabled={busy} onClick={() => void submit(true)}>
                      {t('project.context.check')}
                    </button>
                  </p>
                ) : (
                  draft && (
                    <form
                      className={css.form}
                      onSubmit={(e) => {
                        e.preventDefault()
                        void submit(false)
                      }}
                    >
                      <h3>{t('project.context.draft')}</h3>
                      <label>
                        {t('project.context.brief')}
                        <textarea
                          maxLength={16000}
                          disabled={busy || archived}
                          value={draft.body}
                          onChange={(e) => storage.remember({ ...draft, body: e.target.value })}
                        />
                      </label>
                      {stale && (
                        <div className={css.notice} role="status">
                          <p>{t('project.context.stale')}</p>
                          <button
                            type="button"
                            disabled={busy || archived}
                            onClick={() => {
                              setError('')
                              storage.remember({ ...draft, expectedVersion: current.version })
                            }}
                          >
                            {t('project.context.rebase')}
                          </button>
                        </div>
                      )}
                      <footer>
                        <button type="button" disabled={busy} onClick={discard}>
                          {t('project.context.discard')}
                        </button>
                        <button
                          type="submit"
                          disabled={busy || archived || stale || draft.body.trim() === current.body}
                        >
                          {t('project.context.save')}
                        </button>
                      </footer>
                    </form>
                  )
                )}
                <section className={css.contextSection} aria-label={t('project.context.brief')}>
                  <header>
                    <h3>{t('project.context.brief')}</h3>
                    {!archived && (
                      <button
                        type="button"
                        disabled={blockMemoryChanges}
                        onClick={() => {
                          setSaved(undefined)
                          setError('')
                          storage.remember({ expectedVersion: current.version, body: current.body })
                        }}
                      >
                        {t('project.context.edit')}
                      </button>
                    )}
                  </header>
                  <p className={css.body}>{current.body || t('project.context.empty')}</p>
                </section>
                <ProjectRules
                  project={project.id}
                  scope={scope}
                  archived={archived}
                  revision={revision}
                  refresh={refresh}
                  briefEditing={!!storage.pending}
                  onEditing={setEditingRule}
                />
                {children(blockMemoryChanges)}
              </ProjectMemoryShares>
            )}
          </div>
        </ContextDrawer>
      )}
    </>
  )
}
