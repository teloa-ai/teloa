import { useMemo, useState } from 'react'
import {
  teamPackage,
  versionKey,
  type ResourceDraft,
  type ResourceDraftReceipt,
  type ResourceDraftPreview,
  type TeamResource,
} from '@teloa/protocol'
import { IndustryResourceBrowser } from '../IndustryResourceBrowser.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from './BusinessBuilderPanel.module.css'
import fields from './BusinessSetupManualEditor.module.css'
import { DefinitionPreview } from './DefinitionPreview.tsx'
import { PackagePresentations } from '../presentation/Summary.tsx'

export function definitions(doc: string): TeamResource[] {
  try {
    const parsed = teamPackage.safeParse(JSON.parse(doc))
    return parsed.success ? parsed.data.resources : []
  } catch {
    return []
  }
}
export function Preview({
  draft,
  scope,
  changed,
}: {
  draft: ResourceDraft
  scope: string
  changed: () => void
}) {
  const { t } = useI18n(),
    write = useWorkbenchWrite(scope + draft.id, 'resource-draft'),
    rows = useMemo(() => definitions(draft.document), [draft.document]),
    byVersion = useMemo(() => new Map(rows.map((r) => [versionKey(r), r])), [rows])
  const [chosen, choose] = useState(() => rows.map(versionKey)),
    [preview, setPreview] = useState<ResourceDraftPreview>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [another, setAnother] = useState(false)
  const params = {
    expectedRevision: draft.revision,
    ...(draft.targetTeamId
      ? {
          selected: rows
            .filter((r) => chosen.includes(versionKey(r)))
            .map(({ kind, key, source, version }) => ({ kind, key, source, version })),
        }
      : {}),
  }
  const path = '/api/resource-drafts/' + draft.id
  async function examine() {
    setBusy(true)
    setPreview(undefined)
    setError('')
    setAnother(false)
    try {
      setPreview(await teamRequest<ResourceDraftPreview>(path + '/preview', 'POST', params))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function adopt() {
    if (!preview?.canAdopt) return
    const result = await write.send<ResourceDraftReceipt>(path + '/adopt', {
      ...params,
      previewDigest: preview.previewDigest,
      createAnother: another,
    })
    if (result) changed()
  }
  return (
    <section className={css.panel} aria-label={t('resourceDraft.preview')}>
      {draft.targetTeamId && rows.length > 0 && (
        <fieldset>
          <legend>{t('resourceDraft.properties')}</legend>
          {rows.map((r, i) => (
            <label className={fields.check} key={i}>
              <input
                type="checkbox"
                checked={chosen.includes(versionKey(r))}
                disabled={busy || write.busy}
                onChange={(e) => {
                  const k = versionKey(r)
                  choose((prev) => (e.target.checked ? [...prev, k] : prev.filter((x) => x !== k)))
                  setPreview(undefined)
                }}
              />
              {r.title} · {r.version}{' '}
            </label>
          ))}
        </fieldset>
      )}
      {!preview && (
        <button
          type="button"
          disabled={busy || write.busy || (!!draft.targetTeamId && !chosen.length)}
          onClick={() => void examine()}
        >
          {t('resourceDraft.preview')}
        </button>
      )}
      {preview && (
        <>
          <header className={css.header}>
            <div>
              <h3>
                {t(draft.targetTeamId ? 'resourceDraft.reviewTarget' : 'resourceDraft.reviewNew', {
                  name: preview.targetName,
                })}
              </h3>
              <p>
                {preview.title} · {preview.source} · v{preview.version}
              </p>
            </div>
            <button
              type="button"
              disabled={write.busy}
              onClick={() => {
                setPreview(undefined)
                setAnother(false)
              }}
            >
              {t('resourceDraft.closePreview')}
            </button>
          </header>
          <PackagePresentations items={preview.presentations} resources={preview.resources} />
          <IndustryResourceBrowser
            showCategories={false}
            resources={preview.resources.map((r) => ({ ...r, id: versionKey(r) }))}
            status={(r) =>
              preview.reused.some((ref) => versionKey(ref) === r.id)
                ? t('market.solution.added')
                : t('resourceDraft.toAdd')
            }
            render={(r) => (
              <>
                <p>{r.description}</p>
                {byVersion.has(r.id) && (
                  <DefinitionPreview resource={byVersion.get(r.id)!} definitions={byVersion} />
                )}
                {r.dependencies.length > 0 && (
                  <ul>
                    {r.dependencies.map((d) => (
                      <li key={d.name}>
                        {d.name} · {byVersion.get(versionKey(d.resource))?.title ?? d.resource.key}{' '}
                        · v{d.resource.version}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          />
          {!!preview.missing.length && (
            <p role="status">
              {t('market.industry.inspection.missing')} ·{' '}
              {preview.missing.map((m) => versionKey(m.resource)).join(', ')}
            </p>
          )}
          {preview.unavailablePlugins?.length ? (
            <p role="alert">
              {t('market.preparation.unavailableTeamPlugins')} ·{' '}
              {preview.unavailablePlugins.map(versionKey).join(', ')}
            </p>
          ) : null}
          {!!preview.conflicts.length && (
            <p role="alert">
              {t('business.builder.conflict')} · {preview.conflicts.map(versionKey).join(', ')}
            </p>
          )}
          {preview.reused.length > 0 && (
            <p>
              {t('resourceDraft.reviewedVersion')} · {preview.reused.map(versionKey).join(', ')}
            </p>
          )}
          {!draft.targetTeamId && preview.previous.length > 0 && (
            <label className={fields.check}>
              <input
                type="checkbox"
                checked={another}
                onChange={(e) => setAnother(e.target.checked)}
              />
              {t('resourceDraft.another')}
            </label>
          )}
          <footer className={css.footer}>
            <p>{t('business.manual.note')}</p>
            <button
              className={css.primary}
              type="button"
              disabled={
                !preview.canAdopt ||
                write.busy ||
                (!draft.targetTeamId && !!preview.previous.length && !another)
              }
              onClick={() => void adopt()}
            >
              {t('resourceDraft.apply')}
            </button>
          </footer>
        </>
      )}
      {(write.error || error) && <p role="alert">{write.error || error}</p>}
    </section>
  )
}
