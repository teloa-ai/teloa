import { useEffect, useMemo, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import {
  versionKey,
  type DraftFilePreview,
  type ResourceDraft,
  type ResourceRef,
} from '@teloa/protocol'
import { TemplateShareDrawer } from './TemplateShareDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { downloadReviewedPackage, exportErrorText } from '../download-reviewed-package.ts'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { OfficialSubmission } from '../market-preparation/OfficialSubmission.tsx'
import { TemplateShareCard } from './TemplateShareCard.tsx'
import { definitions } from './Preview.tsx'
import css from './TemplateShareDrawer.module.css'

export function DraftFileShare({ id, close }: { id: string; close: () => void }) {
  const { t } = useI18n()
  const draft = '/api/resource-drafts/' + id
  // Opening the drawer reads one current edition even if the editor missed a workbench event.
  const { data, error: readError } = useBusinessRead<ResourceDraft>(draft)
  const document = data?.document
  const resources = useMemo(() => (document ? definitions(document) : []), [document])
  const [selected, choose] = useState<ResourceRef[]>([])
  const [preview, show] = useState<DraftFilePreview>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false)
  const active = useRef<AbortController>()
  useEffect(() => () => active.current?.abort(), [])
  const keys = new Set(selected.map(versionKey))
  function changeSelection(next: ResourceRef[]) {
    choose(next.map(({ source, kind, key, version }) => ({ source, kind, key, version })))
    show(undefined)
    setError('')
    setSaved(false)
  }
  async function run(download: boolean) {
    if (!data || active.current || !selected.length || (download && !preview)) return
    const root = draft + '/editions/' + data.revision
    const cancel = new AbortController()
    active.current = cancel
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      if (download && preview) {
        await downloadReviewedPackage(
          root + '/exports/download',
          { selected },
          preview,
          cancel.signal,
        )
        if (!cancel.signal.aborted) setSaved(true)
      } else {
        const file = await teamRequest<DraftFilePreview>(
          root + '/exports/preview',
          'POST',
          { selected },
          cancel.signal,
        )
        if (!cancel.signal.aborted) show(file)
      }
    } catch (cause) {
      if (!cancel.signal.aborted) {
        show(undefined)
        setError(exportErrorText(cause as Error, t))
      }
    } finally {
      if (!cancel.signal.aborted) {
        active.current = undefined
        setBusy(false)
      }
    }
  }
  return (
    <TemplateShareDrawer open title={t('templateShare.previewShare')} close={close}>
      {!data ? (
        <RequestStatus error={readError} />
      ) : data.status !== 'draft' ? (
        <p role="alert">{t('templateShare.inspectionStale')}</p>
      ) : (
        <>
          <p className={css.note}>
            {data.title} · {t('resourceDraft.reviewedVersion')} v{data.revision}
          </p>
          {resources.length ? (
            <fieldset className={css.composition} disabled={busy}>
              <legend>{t('templateShare.resources')}</legend>
              <button
                type="button"
                className={css.textButton}
                onClick={() => changeSelection(keys.size === resources.length ? [] : resources)}
              >
                {t(
                  keys.size === resources.length
                    ? 'business.history.clear'
                    : 'business.history.selectAll',
                )}
              </button>
              <ul>
                {resources.map((r) => (
                  <li key={versionKey(r)}>
                    <label className={css.option}>
                      <input
                        type="checkbox"
                        checked={keys.has(versionKey(r))}
                        onChange={(e) =>
                          changeSelection(
                            e.currentTarget.checked
                              ? [...selected, r]
                              : selected.filter((entry) => versionKey(entry) !== versionKey(r)),
                          )
                        }
                      />
                      <span className={css.compositionText}>
                        <strong>{r.title}</strong>
                        <small>
                          {r.source}/{r.key} · v{r.version}
                        </small>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          ) : (
            <p role="alert">{t('create.conflict')}</p>
          )}
          {!preview && (
            <button
              type="button"
              className={css.primary}
              disabled={busy || !selected.length}
              onClick={() => void run(false)}
            >
              {t('templateShare.preview')}
            </button>
          )}
          {preview && (
            <>
              <TemplateShareCard key={preview.digest} preview={preview}>
                <button
                  type="button"
                  className={css.primary}
                  disabled={busy}
                  onClick={() => void run(true)}
                >
                  <Download size={16} aria-hidden />
                  {t('templateShare.export')}
                </button>
              </TemplateShareCard>
              <p className={css.note}>
                {preview.source}/{preview.key} · {preview.bytes} B<br />
                SHA-256 · <code>{preview.digest}</code>
              </p>
              <details className={css.disclosure}>
                <summary>
                  {t('templateShare.files')} · {preview.resources.length}
                </summary>
                <div className={css.detailContent}>
                  {preview.resources.map(({ digest, ...r }) => (
                    <details key={digest}>
                      <summary>
                        {r.title} · v{r.version}
                      </summary>
                      <pre>{JSON.stringify(r, null, 2)}</pre>
                    </details>
                  ))}
                  {preview.presentations?.length ? (
                    <pre>{JSON.stringify(preview.presentations, null, 2)}</pre>
                  ) : null}
                  {preview.handoffs?.length ? (
                    <pre>{JSON.stringify(preview.handoffs, null, 2)}</pre>
                  ) : null}
                </div>
              </details>
              <OfficialSubmission />
              {!!preview.missing.length && (
                <section>
                  <h3>{t('templateShare.requirements')}</h3>
                  <ul>
                    {preview.missing.map((d) => (
                      <li
                        key={
                          versionKey(d.neededBy) + ' ' + versionKey(d.resource) + ' ' + d.required
                        }
                      >
                        {d.neededBy.key} → {versionKey(d.resource)} ·{' '}
                        {t(
                          d.required
                            ? 'market.industry.contents.requiredYes'
                            : 'market.skillSecrets.optional',
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {!!preview.omittedHandoffs.length && (
                <p>
                  {t('resourceDraft.omittedHandoffs')} · {preview.omittedHandoffs.join('、')}
                </p>
              )}
              {!!preview.omittedPresentations.length && (
                <p>
                  {t('resourceDraft.omittedPresentations')} ·{' '}
                  {preview.omittedPresentations.map(versionKey).join(', ')}
                </p>
              )}
            </>
          )}
          {saved && <p role="status">{t('export.fileReady')}</p>}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </TemplateShareDrawer>
  )
}
