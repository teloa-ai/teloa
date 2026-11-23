import { useState } from 'react'
import {
  defaultPresentation,
  presentedResource,
  presentationFits,
  presentationSettings,
  versionKey,
  type TeamDetail,
  type PresentationEdition,
  type PresentationSettings,
  type PresentationReview,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { teamRequest } from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { PresentationSummary } from './Summary.tsx'
import { PresentationFields } from './Fields.tsx'
import css from './BusinessConfigurationSurface.module.css'
import form from '../resource-drafts/BusinessSetupManualEditor.module.css'

type Item = TeamDetail['resources'][number]
type Edit = { base: number; settings: PresentationSettings }
interface History {
  editions: PresentationEdition[]
  nextBefore: number | null
}

function same(a: PresentationSettings, b: PresentationSettings) {
  return (
    JSON.stringify(presentationSettings.safeParse(a).data) ===
    JSON.stringify(presentationSettings.safeParse(b).data)
  )
}
function recover(key: string, kind: string) {
  try {
    const item = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    const data = presentationSettings.safeParse(item?.settings)
    if (
      Number.isSafeInteger(item?.base) &&
      item.base >= 0 &&
      data.success &&
      data.data.kind === kind
    )
      return { base: item.base as number, settings: data.data }
  } catch {
    /* Storage can be disabled. */
  }
  return undefined
}
function Editor({
  team,
  item,
  scope,
  changed,
}: {
  team: TeamDetail
  item: Item
  scope: string
  changed: () => void
}) {
  const { t } = useI18n(),
    original = defaultPresentation(item.resource)!,
    current = item.settings ?? original,
    revision = item.settingsRevision ?? 0
  const path = '/api/teams/' + team.id + '/resources/' + item.id + '/presentation',
    key = 'teloa:presentation:' + scope + ':' + item.id
  const [edit, setEdit] = useState<Edit | undefined>(() => recover(key, original.kind)),
    [review, setReview] = useState<PresentationReview>()
  const [history, openHistory] = useState(false),
    [before, setBefore] = useState<number | null>(null)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, markSaved] = useState(false)
  const write = useWorkbenchWrite(scope + item.id, 'presentation')
  const editions = useBusinessRead<History>(
    history ? path + '/history' + (before ? '?before=' + before : '') : null,
    revision,
  )
  const value = edit?.settings ?? current,
    dirty = !!edit && !same(value, current),
    conflict = dirty && edit.base !== revision
  const definitions = team.resources.map((r) => presentedResource(r.resource, r.settings))
  const byVersion = new Map(definitions.map((r) => [versionKey(r), r]))
  const checked = presentationSettings.safeParse(value),
    valid =
      checked.success &&
      presentationFits(item.resource, checked.data, (ref) => byVersion.get(versionKey(ref)))
  function remember(next: Edit | undefined) {
    setEdit(next)
    try {
      if (next) sessionStorage.setItem(key, JSON.stringify(next))
      else sessionStorage.removeItem(key)
    } catch {
      /* Continue in this tab. */
    }
  }
  function change(settings: PresentationSettings, base = edit?.base ?? revision) {
    setReview(undefined)
    setError('')
    markSaved(false)
    remember(same(settings, current) ? undefined : { base, settings })
  }
  async function examine() {
    if (!checked.success || !edit || busy || conflict) return
    setBusy(true)
    setError('')
    markSaved(false)
    try {
      setReview(
        await teamRequest<PresentationReview>(path + '/preview', 'POST', {
          expectedRevision: edit.base,
          settings: checked.data,
        }),
      )
    } catch (e) {
      setError((e as Error).message)
      changed()
    } finally {
      setBusy(false)
    }
  }
  async function confirm() {
    if (!edit || !review || busy || conflict) return
    setBusy(true)
    setError('')
    try {
      const receipt = await write.send<{ revision: number }>(
        path,
        {
          expectedRevision: edit.base,
          settings: edit.settings,
          previewDigest: review.previewDigest,
        },
        'PUT',
      )
      if (!receipt) {
        const result = await teamRequest<History>(path + '/history').catch(() => undefined)
        const latest = result?.editions[0]
        if (
          !latest ||
          latest.revision <= edit.base ||
          !same(latest.settings ?? original, review.after)
        )
          return
      }
      remember(undefined)
      setReview(undefined)
      markSaved(true)
    } finally {
      changed()
      setBusy(false)
    }
  }
  return (
    <div className={css.settingsPanel}>
      <h2>{item.resource.title}</h2>
      <p className={css.settingsHint}>
        {item.resource.source} · v{item.resource.version} · {t('presentation.current')} {revision}
      </p>
      <div className={form.editor}>
        <fieldset disabled={busy}>
          {review && !conflict ? (
            <>
              <section>
                <h3>{t('presentation.current')}</h3>
                <PresentationSummary
                  resource={item.resource}
                  resources={definitions}
                  settings={review.before}
                />
              </section>
              <section>
                <h3>{t('presentation.proposed')}</h3>
                <PresentationSummary
                  resource={item.resource}
                  resources={definitions}
                  settings={review.after}
                />
              </section>
              <div className={form.actions}>
                <button type="button" onClick={() => void confirm()}>
                  {t('presentation.apply')}
                </button>
                <button type="button" onClick={() => setReview(undefined)}>
                  {t('resourceDraft.closePreview')}
                </button>
              </div>
            </>
          ) : (
            <>
              <PresentationFields
                resource={item.resource}
                byVersion={byVersion}
                value={value}
                change={change}
              />
              {conflict && (
                <div role="alert">
                  <p>{t('business.manual.stale')}</p>
                  <details>
                    <summary>{t('presentation.current')}</summary>
                    <PresentationSummary
                      resource={item.resource}
                      resources={definitions}
                      settings={current}
                    />
                  </details>
                  <button type="button" onClick={() => change(value, revision)}>
                    {t('resourceDraft.rebase')}
                  </button>
                </div>
              )}
              {!valid && <p role="alert">{t('presentation.invalid')}</p>}
              <div className={form.actions}>
                <button
                  type="button"
                  disabled={!dirty || !valid || conflict}
                  onClick={() => void examine()}
                >
                  {t('presentation.review')}
                </button>
                <button type="button" disabled={!edit} onClick={() => change(current, revision)}>
                  {t('market.common.cancel')}
                </button>
                <button
                  type="button"
                  disabled={same(value, original)}
                  onClick={() => change(original)}
                >
                  {t('presentation.restore')}
                </button>
              </div>
            </>
          )}
        </fieldset>
      </div>
      {saved && <p role="status">{t('profile.saved')}</p>}
      {(error || (!saved && write.error)) && <p role="alert">{error || write.error}</p>}
      <details onToggle={(e) => openHistory(e.currentTarget.open)}>
        <summary>{t('presentation.history')}</summary>
        {history &&
          (editions.data ? (
            <>
              <ol>
                {editions.data.editions.map((e) => (
                  <li key={e.revision}>
                    <details>
                      <summary>
                        {e.revision === 0 ? t('presentation.restore') : 'v' + e.revision}
                      </summary>
                      <PresentationSummary
                        resource={item.resource}
                        resources={definitions}
                        settings={e.settings ?? original}
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => change(e.settings ?? original, revision)}
                      >
                        {t('presentation.useEdition')}
                      </button>
                    </details>
                  </li>
                ))}
              </ol>
              {editions.data.nextBefore !== null && (
                <button type="button" onClick={() => setBefore(editions.data!.nextBefore)}>
                  {t('resourceDraft.next')}
                </button>
              )}
              {before !== null && (
                <button type="button" onClick={() => setBefore(null)}>
                  {t('resourceDraft.latest')}
                </button>
              )}
            </>
          ) : (
            <RequestStatus error={editions.error} />
          ))}
      </details>
    </div>
  )
}
export default function TeamPresentation({
  team,
  scope,
  changed,
  close,
}: {
  team: TeamDetail
  scope: string
  changed: () => void
  close: () => void
}) {
  const { t } = useI18n(),
    items = team.resources.filter((r) => defaultPresentation(r.resource))
  const [selected, select] = useState(items[0]?.id),
    item = items.find((i) => i.id === selected) ?? items[0]
  return (
    <ContextDrawer
      title={t('presentation.settings') + ' · ' + team.name}
      close={close}
      className={css.settingsDrawer ?? ''}
    >
      <div className={css.detailsBody}>
        <div className={css.settingsLayout}>
          <nav aria-label={t('presentation.settings')} className={css.settingsNav}>
            {items.map((r) => (
              <button
                type="button"
                key={r.id}
                aria-current={r.id === item?.id ? 'page' : undefined}
                onClick={() => select(r.id)}
              >
                {r.resource.title}
              </button>
            ))}
          </nav>
          {item && <Editor key={item.id} team={team} item={item} scope={scope} changed={changed} />}
        </div>
      </div>
    </ContextDrawer>
  )
}
