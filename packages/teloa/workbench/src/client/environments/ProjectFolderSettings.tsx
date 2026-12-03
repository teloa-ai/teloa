import { environmentLabel } from './environment-label.ts'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { ArrowUp, ArrowDown, Folder } from 'lucide-react'
import { useProjectFolderManagement } from './project-folder-state.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'
import type { PersonalNodeRegistration } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useLightDraft } from '../light-dialog-drafts.ts'
import css from './WorkspaceSettings.module.css'

export function ProjectFolderSettings({
  owner,
  environments,
}: {
  owner: DirectoryOwner
  environments: readonly PersonalNodeRegistration[]
}) {
  const { t } = useI18n()
  const active = environments.filter((n) => !n.revokedAt && (n.teamId === null || n.teamName))
  const heading = useRef<HTMLHeadingElement>(null)
  const first = active[0]?.environmentId
  const [chosen, setChosen] = useLightDraft<string>(
    'settings-folder-target:' + owner.workspace.id + ':' + owner.sessionId,
    () => '',
  )
  useEffect(() => {
    if (!chosen && first) setChosen(first)
  }, [chosen, first, setChosen])
  const selected = active.find((n) => n.environmentId === (chosen || first))
  if (!active.length) return null
  return (
    <section className={css.page} aria-label={t('place.workspace')}>
      <h2 ref={heading} tabIndex={-1}>
        {t('place.workspace')}
      </h2>
      <label>
        {t('components.target')}{' '}
        <select
          value={selected?.environmentId ?? ''}
          onChange={(event) => setChosen(event.target.value)}
        >
          {!selected && <option value="">{t('place.unavailable')}</option>}
          {active.map((n) => {
            const name = environmentLabel(t, n, active)
            return (
              <option key={n.environmentId} value={n.environmentId}>
                {n.teamName && n.teamName !== name && n.teamName + ' · '}
                {name}
                {n.online ? '' : ' · ' + t('place.offline')}
              </option>
            )
          })}
        </select>
      </label>
      {selected && (
        <WorkspaceSettings
          key={selected.environmentId}
          owner={owner}
          target={selected}
          heading={heading}
        />
      )}
    </section>
  )
}

function WorkspaceSettings({
  owner,
  target,
  heading,
}: {
  owner: DirectoryOwner
  target: PersonalNodeRegistration
  heading: RefObject<HTMLHeadingElement | null>
}) {
  const management = useProjectFolderManagement(owner, target.environmentId)
  const { t } = useI18n()
  const state = management.state
  const [removing, setRemoving] = useState<string>(),
    [confirmed, setConfirmed] = useState(false)
  const editButtons = useRef(new Map<string, HTMLButtonElement>()),
    removeButtons = useRef(new Map<string, HTMLButtonElement>())
  const busy = !!state.pending || !state.ready
  const missingEdit =
    state.ready && state.editing && !state.rows.some((row) => row.id === state.editing)
  const operationError = state.error
  useEffect(() => {
    if (
      removing &&
      state.ready &&
      !state.rows.some((row) => row.id === removing) &&
      !state.pending
    ) {
      setRemoving(undefined)
      setConfirmed(false)
      heading.current?.focus()
    }
  }, [removing, state.ready, state.rows, state.pending, heading])
  return (
    <div data-project-folders={target.environmentId}>
      {!state.ready && <p role="status">{t('workspaceSettings.waiting')}</p>}
      {operationError && (
        <p role="alert">
          {operationError}{' '}
          <button type="button" onClick={management.refresh}>
            {t('common.retry')}
          </button>
        </p>
      )}
      {state.notice && <p role="status">{state.notice}</p>}
      <form
        className={css.add}
        onSubmit={(event) => {
          event.preventDefault()
          void management.create()
        }}
      >
        <label>
          {t('workspaceSettings.addExisting')}
          <input
            aria-label={t('workspaceSettings.pathAria')}
            placeholder="/path/to/project"
            value={state.path}
            onChange={(event) => management.setPath(event.target.value)}
            disabled={busy}
          />
        </label>
        <button type="submit" disabled={busy || !target.online || !state.path.trim()}>
          {state.pending?.kind === 'add'
            ? t('workspaceSettings.adding')
            : t('workspaceSettings.add')}
        </button>
      </form>
      <p className={css.hint} role="note">
        {t('workspaceSettings.webPickerHint')}
      </p>
      {state.ready && state.rows.length === 0 && <p>{t('workspaceSettings.empty')}</p>}
      {missingEdit && state.editing && (
        <div className={css.editor}>
          <p role="status">{t('workspaceSettings.removedDraft')}</p>
          <label>
            {t('workspaceSettings.removedDraftLabel')}
            <input readOnly value={state.drafts[state.editing]?.value ?? ''} />
          </label>
          <small>{t('workspaceSettings.originalId', { id: state.editing })}</small>
          <button
            type="button"
            onClick={() => {
              management.closeEditor()
              heading.current?.focus()
            }}
          >
            {t('workspaceSettings.collapseDraft')}
          </button>
        </div>
      )}
      <ol className={css.list} aria-label={t('workspaceSettings.directoryAria')}>
        {state.rows.map((row, index) => {
          const id = row.id,
            draft = state.drafts[id],
            conflict = draft && draft.baseTitle !== row.title
          return (
            <li className={css.row} key={id}>
              <div className={css.summary}>
                <Folder size={18} />
                <div>
                  <strong>{row.title}</strong>
                  <code>{row.path}</code>
                  <small>
                    {t('workspaceSettings.linkedSessions', { count: row.linkedConversations })}
                  </small>
                </div>
              </div>
              <div className={css.actions}>
                <button
                  ref={(node) => {
                    if (node) editButtons.current.set(id, node)
                    else editButtons.current.delete(id)
                  }}
                  type="button"
                  onClick={() => management.edit(id)}
                  disabled={busy}
                >
                  {t('workspaceSettings.rename')}
                  <span className={css.hidden}> {row.title}</span>
                </button>
                <button
                  type="button"
                  aria-label={t('workspaceSettings.moveUp', { title: row.title })}
                  disabled={busy || index === 0}
                  onClick={() => void management.move(id, 'up')}
                >
                  <ArrowUp size={16} />
                </button>
                <button
                  type="button"
                  aria-label={t('workspaceSettings.moveDown', { title: row.title })}
                  disabled={busy || index === state.rows.length - 1}
                  onClick={() => void management.move(id, 'down')}
                >
                  <ArrowDown size={16} />
                </button>
                <button
                  ref={(node) => {
                    if (node) removeButtons.current.set(id, node)
                    else removeButtons.current.delete(id)
                  }}
                  type="button"
                  onClick={() => {
                    setRemoving(id)
                    setConfirmed(false)
                  }}
                  disabled={busy}
                >
                  {t('workspaceSettings.remove')}
                  <span className={css.hidden}> {row.title}</span>
                </button>
              </div>
              {state.editing === id && draft && (
                <form
                  className={css.editor}
                  onSubmit={(event) => {
                    event.preventDefault()
                    void management.rename(id)
                  }}
                >
                  <label>
                    {t('workspaceSettings.name')}
                    <input
                      autoFocus
                      aria-label={t('workspaceSettings.nameAria', { title: row.title })}
                      value={draft.value}
                      maxLength={200}
                      disabled={busy}
                      onChange={(event) => management.setTitle(event.target.value)}
                    />
                  </label>
                  {conflict && (
                    <p role="alert">
                      {t('workspaceSettings.nameConflict', { title: row.title })}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => management.acceptCurrentTitle(id)}
                      >
                        {t('workspaceSettings.reviewedName')}
                      </button>
                    </p>
                  )}
                  <div className={css.actions}>
                    <button type="submit" disabled={busy || conflict || !draft.value.trim()}>
                      {t('workspaceSettings.saveName')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        management.closeEditor()
                        editButtons.current.get(id)?.focus()
                      }}
                    >
                      {t('workspaceSettings.collapse')}
                    </button>
                  </div>
                </form>
              )}
              {removing === id && (
                <div className={css.editor}>
                  <p>{t('workspaceSettings.removeDescription', { title: row.title })}</p>
                  <label className={css.confirm}>
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(event) => setConfirmed(event.target.checked)}
                      disabled={busy}
                    />
                    {t('workspaceSettings.confirmRegistrationRemoval')}
                  </label>
                  <div className={css.actions}>
                    <button
                      type="button"
                      disabled={busy || !confirmed}
                      onClick={() => void management.remove(id, confirmed)}
                    >
                      {t('workspaceSettings.confirmRemove')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRemoving(undefined)
                        setConfirmed(false)
                        removeButtons.current.get(id)?.focus()
                      }}
                    >
                      {t('workspaceSettings.cancel')}
                    </button>
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
