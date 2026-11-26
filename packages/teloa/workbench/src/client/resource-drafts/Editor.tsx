import { useMemo, useState } from 'react'
import type { ResourceDraft, ResourceDraftReceipt, TeamDetail } from '@teloa/protocol'
import { readDraft, saveDraft } from '../conversation/drafts.ts'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { useSurfacePress } from '../use-surface-press.ts'
import { DraftFileShare } from './DraftFileShare.tsx'
import { DefinitionEditor } from './DefinitionEditor.tsx'
import { AssistantPanel } from './AssistantPanel.tsx'
import { EmployeeAdoptionLinks } from '../employees/EmployeeAdoptionLinks.tsx'
import { definitions, Preview } from './Preview.tsx'
import { originLink } from './links.ts'
import { LeaveDraft } from './LeaveDraft.tsx'
import css from './BusinessSetupManualEditor.module.css'
import layout from './BuilderLayout.module.css'

type Editing = { revision: number; title: string; document: string }
function recover(scope: string, id: string) {
  try {
    const saved: unknown = JSON.parse(readDraft(scope, id, 'resource'))
    if (
      saved &&
      typeof saved === 'object' &&
      'revision' in saved &&
      typeof saved.revision === 'number' &&
      'title' in saved &&
      typeof saved.title === 'string' &&
      'document' in saved &&
      typeof saved.document === 'string'
    )
      return saved as Editing
  } catch {
    /* No local edits in this tab. */
  }
  return null
}
function Editions({ draft, root }: { draft: ResourceDraft; root: string }) {
  const { t } = useI18n(),
    [revision, show] = useState<number>(),
    [before, page] = useState<number>(),
    versions = useBusinessRead<{
      items: { revision: number; title: string }[]
      next: number | null
    }>(root + '/editions' + (before ? '?before=' + before : ''), draft.revision, true)
  const version = useBusinessRead<Editing>(revision ? root + '/editions/' + revision : null)
  return (
    <section aria-label={t('resourceDraft.history')}>
      {versions.data?.items.map((v) => (
        <button type="button" key={v.revision} onClick={() => show(v.revision)}>
          {v.title} · v{v.revision}
        </button>
      ))}
      {versions.data?.next && (
        <button onClick={() => page(versions.data?.next ?? undefined)}>
          {t('resourceDraft.next')}
        </button>
      )}
      {before && (
        <button
          type="button"
          onClick={() => {
            show(undefined)
            page(undefined)
          }}
        >
          {t('resourceDraft.latest')}
        </button>
      )}
      {revision &&
        (version.data ? (
          <pre data-draft-edition={version.data.revision}>{version.data.document}</pre>
        ) : (
          <RequestStatus error={version.error} />
        ))}
      {versions.error && <p role="alert">{versions.error}</p>}
    </section>
  )
}
export function Editor({
  draft,
  scope,
  refresh,
}: {
  draft: ResourceDraft
  scope: string
  refresh: () => void
}) {
  const { t } = useI18n(),
    root = '/api/resource-drafts/' + draft.id,
    write = useWorkbenchWrite(scope + draft.id, 'resource-draft')
  const press = useSurfacePress(scope + ':' + draft.id)
  const [local, setLocal] = useState<Editing | null>(() => recover(scope, draft.id)),
    [discard, setDiscard] = useState(false),
    [history, showHistory] = useState(false),
    [share, setShare] = useState(false),
    [pane, setPane] = useState<'conversation' | 'preview'>('conversation')
  const adopted = useBusinessRead<TeamDetail>(
    draft.status === 'adopted' && draft.origin === 'employees' && draft.teamId
      ? '/api/teams/' + draft.teamId
      : null,
    draft.revision,
  )
  const resources = useMemo(() => definitions(draft.document), [draft.document])
  const edit = local ?? draft,
    dirty = !!local && (local.title !== draft.title || local.document !== draft.document)
  const conflict = dirty && local.revision !== draft.revision
  function acknowledgeRevision() {
    change({ ...edit, revision: draft.revision })
  }
  function change(next: Editing | null) {
    const saved = next
      ? { revision: next.revision, title: next.title, document: next.document }
      : null
    saveDraft(scope, draft.id, 'resource', saved ? JSON.stringify(saved) : '')
    setLocal(saved)
  }
  async function save() {
    const result = await write.send<ResourceDraftReceipt>(
      root,
      {
        expectedRevision: edit.revision,
        title: edit.title,
        source: { kind: 'manual', document: edit.document },
      },
      'PUT',
    )
    if (result) {
      change(null)
      refresh()
    } else refresh()
  }
  async function cancel() {
    const result = await write.send<ResourceDraftReceipt>(root + '/discard', {
      expectedRevision: draft.revision,
    })
    if (result) {
      change(null)
      setDiscard(false)
      refresh()
    } else refresh()
  }
  return (
    <section className={css.editor} data-resource-draft={draft.id} {...press.surface}>
      {dirty && <LeaveDraft />}
      <header className={layout.header}>
        <h2>{draft.title}</h2>
        <a href={originLink(draft)}>{t('resourceDraft.backToSource')}</a>
        {draft.status === 'draft' && (
          <button
            type="button"
            disabled={dirty || !resources.length}
            onClick={() => setShare(true)}
          >
            {t('templateShare.previewShare')}
          </button>
        )}
        <span>
          v{draft.revision} ·{' '}
          {draft.status === 'adopted'
            ? t('resourceDraft.applied')
            : draft.status === 'discarded'
              ? t('business.builder.discard')
              : t('business.manual.editTab')}
        </span>
      </header>
      {share && <DraftFileShare key={draft.id} id={draft.id} close={() => setShare(false)} />}
      {draft.status === 'adopted' && draft.teamId && (
        <p>
          <a href={'#business?team=' + draft.teamId}>{t('business.builder.open')}</a>
        </p>
      )}
      {adopted.data && resources.length === 1 && (
        <EmployeeAdoptionLinks team={adopted.data} selected={resources} />
      )}
      <div className={layout.workspace} data-pane={pane}>
        {draft.status === 'draft' && (
          <div className={layout.tabs} role="group" aria-label={t('business.builder.title')}>
            <button
              type="button"
              aria-pressed={pane === 'conversation'}
              onClick={() => setPane('conversation')}
            >
              {t('business.builder.conversation')}
            </button>
            <button
              type="button"
              aria-pressed={pane === 'preview'}
              onClick={() => setPane('preview')}
            >
              {t('business.builder.previewTab')}
            </button>
          </div>
        )}
        <div className={layout.conversation} data-finished={draft.status !== 'draft'}>
          <AssistantPanel scope={scope} draft={draft} dirty={dirty} changed={refresh} />
          {draft.status === 'draft' && (
            <>
              <fieldset disabled={write.busy}>
                <label>
                  {t('resourceDraft.name')}
                  <input
                    value={edit.title}
                    maxLength={240}
                    onChange={(e) => change({ ...edit, title: e.target.value })}
                  />
                </label>
                <details>
                  <summary>{t('business.manual.title')}</summary>
                  <DefinitionEditor
                    name={edit.title}
                    document={edit.document}
                    update={(document) => change({ ...edit, document })}
                  />
                </details>
                {dirty && <p role="status">{t('resourceDraft.unsaved')}</p>}
                {conflict && (
                  <div role="alert">
                    <p>{t('resourceDraft.conflict')}</p>
                    <details>
                      <summary>
                        {t('resourceDraft.reviewedVersion')} · v{draft.revision}
                      </summary>
                      <strong>{draft.title}</strong>
                      <pre>{draft.document}</pre>
                    </details>
                    <button
                      type="button"
                      onPointerDown={(event) => press.begin(event, acknowledgeRevision)}
                      onClick={acknowledgeRevision}
                    >
                      {t('resourceDraft.rebase')}
                    </button>
                  </div>
                )}
                <div className={css.actions}>
                  <button
                    type="button"
                    disabled={!dirty || conflict || !edit.title.trim()}
                    onClick={() => void save()}
                  >
                    {t('resourceDraft.save')}
                  </button>
                  <button type="button" disabled={!dirty} onClick={() => change(null)}>
                    {t('market.common.cancel')}
                  </button>
                </div>
              </fieldset>
              <div className={css.actions}>
                <button type="button" onClick={() => setDiscard(!discard)}>
                  {t('business.builder.discard')}
                </button>
                {discard && (
                  <button type="button" disabled={write.busy} onClick={() => void cancel()}>
                    {t('business.builder.discardConfirm')}
                  </button>
                )}
              </div>
            </>
          )}
          {dirty && draft.status !== 'draft' && (
            <div role="alert">
              <p>{t('resourceDraft.conflict')}</p>
              <pre>{edit.document}</pre>
            </div>
          )}
          {write.error && <p role="alert">{write.error}</p>}
          <button
            className={layout.history}
            type="button"
            aria-expanded={history}
            onPointerDown={(event) => press.begin(event, () => showHistory(!history))}
            onClick={() => showHistory(!history)}
          >
            {t('resourceDraft.history')}
          </button>
          {history && <Editions draft={draft} root={root} />}
        </div>
        {draft.status === 'draft' && (
          <div className={layout.preview}>
            {dirty ? (
              <p role="status">{t('resourceDraft.unsaved')}</p>
            ) : (
              <Preview key={draft.revision} draft={draft} scope={scope} changed={refresh} />
            )}
          </div>
        )}
      </div>
    </section>
  )
}
export function DraftReader({
  id,
  team,
  scope,
  revision,
  refresh,
}: {
  id: string
  team: string | null
  scope: string
  revision: number
  refresh: () => void
}) {
  const { data, error } = useBusinessRead<ResourceDraft>(
    '/api/resource-drafts/' + id,
    revision,
    true,
  )
  if (!data || data.targetTeamId !== team)
    return <RequestStatus error={error ?? (data ? 'resource_draft_scope_changed' : undefined)} />
  return <Editor key={id} draft={data} scope={scope} refresh={refresh} />
}
