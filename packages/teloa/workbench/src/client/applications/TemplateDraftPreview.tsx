import { useEffect, useRef, useState } from 'react'
import type { ResourceDraftSummary, TeamPreview } from '@teloa/protocol'
import { RequestStatus } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamApi, teamRequest } from '../teams-client.ts'
import { downloadTemplate } from './download-template.ts'
import css from './CreateEntry.module.css'

export function TemplateDraftPreview({ draft }: { draft: ResourceDraftSummary }) {
  const { t } = useI18n()
  const [review, setReview] = useState<{ document: string; view: TeamPreview }>()
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const active = useRef<AbortController>()
  useEffect(() => () => active.current?.abort(), [])
  async function inspect() {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError('')
    try {
      const edition = await teamRequest<{ document: string; title: string }>(
        '/api/resource-drafts/' + draft.id + '/editions/' + draft.revision,
        'GET',
        undefined,
        controller.signal,
      )
      const view = await teamApi.preview(
        {
          source: { kind: 'file', document: edition.document },
          target: { mode: 'new-team', name: edition.title },
        },
        controller.signal,
      )
      if (!controller.signal.aborted) setReview({ document: edition.document, view })
    } catch (reason) {
      if (!controller.signal.aborted) setError((reason as Error).message)
    } finally {
      if (!controller.signal.aborted) {
        active.current = undefined
        setBusy(false)
      }
    }
  }
  return (
    <div className={css.preview}>
      {error && <RequestStatus error={error} />}
      {!review ? (
        <button type="button" disabled={busy} onClick={() => void inspect()}>
          {t('market.skill.adoption.preview')}
        </button>
      ) : (
        <>
          <strong>
            {review.view.title} · {review.view.version}
          </strong>
          <ul>
            {review.view.resources.map((r) => (
              <li key={r.digest}>
                {r.title} · {r.version}
              </li>
            ))}
          </ul>
          <details>
            <summary>{t('business.manual.title')}</summary>
            <pre>{review.document}</pre>
          </details>
          {review.view.conflicts.length > 0 && <p role="alert">{t('mcp.setup.conflict')}</p>}
          <button
            type="button"
            disabled={!!review.view.conflicts.length}
            onClick={() => downloadTemplate(review.document, review.view)}
          >
            {t('export.download')}
          </button>
        </>
      )}
    </div>
  )
}
