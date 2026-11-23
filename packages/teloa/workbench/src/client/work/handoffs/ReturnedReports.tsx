import { useState } from 'react'
import type { ReturnedReport, ReturnedHandoff } from '@teloa/protocol'
import { scopePath, useBusinessRead, RequestStatus } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { ContextDrawer } from '../../ContextDrawer.tsx'
import { ArtifactAssetDownload } from '../../artifacts/ArtifactAssetPreview.tsx'
import { MarkdownPreview } from '../../artifacts/knowledge-markdown.tsx'
import css from '../TaskPage.module.css'

export function ReturnedReports({
  team,
  record,
  employee,
  revision,
}: {
  team: string
  record: string
  employee: string | null
  revision: number
}) {
  const { t } = useI18n(),
    root = '/api/teams/' + team + '/records/' + record + '/handoffs'
  const [before, setBefore] = useState<string | null>(null),
    [selected, setSelected] = useState<{ id: string; version: number } | null>(null)
  const read = useBusinessRead<{ items: ReturnedHandoff[]; next: string | null }>(
    scopePath(root, employee, { before }),
    revision,
    true,
  )
  const detail = useBusinessRead<ReturnedReport>(
    selected
      ? scopePath(root + '/' + selected.id + '/reports/' + selected.version, employee)
      : null,
    revision,
    true,
  )
  if (!read.data?.items.length && !before)
    return read.error ? <RequestStatus error={read.error} /> : null
  return (
    <section className={css.block}>
      <h3>{t('workHandoff.results')}</h3>
      {read.data?.items.map((h) => (
        <div key={h.id}>
          {h.title}{' '}
          {h.version && (
            <button type="button" onClick={() => setSelected({ id: h.id, version: h.version! })}>
              {h.reportTitle} · v{h.version} · {t('delivery.' + h.status)}
            </button>
          )}
        </div>
      ))}
      {read.data?.next && (
        <button onClick={() => setBefore(read.data!.next)}>{t('project.overview.loadMore')}</button>
      )}
      {before && <button onClick={() => setBefore(null)}>{t('project.back')}</button>}
      {selected && (
        <ContextDrawer
          title={detail.data?.title ?? t('workHandoff.results')}
          close={() => setSelected(null)}
          compact={false}
          padded
        >
          {!detail.data ? (
            <RequestStatus error={detail.error} />
          ) : (
            <>
              <label>
                {t('delivery.versions')}
                <select
                  value={selected.version}
                  aria-label={t('delivery.versions')}
                  onChange={(e) => setSelected({ ...selected, version: Number(e.target.value) })}
                >
                  {detail.data.versions.map((v) => (
                    <option key={v} value={v}>
                      v{v}
                    </option>
                  ))}
                </select>
              </label>
              <p>{t('delivery.' + detail.data.status)}</p>
              <MarkdownPreview markdown={detail.data.body} images={false} />
              <ul>
                {detail.data.files.map((f) => (
                  <li key={f.id}>
                    {f.title} <ArtifactAssetDownload file={f} employee={employee} />
                  </li>
                ))}
              </ul>
              <ul>
                {detail.data.decisions.map((d, i) => (
                  <li key={i}>{d.reason}</li>
                ))}
              </ul>
            </>
          )}
        </ContextDrawer>
      )}
    </section>
  )
}
