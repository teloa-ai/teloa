import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { ResourceDraftSummary } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { authoringLink } from '../resource-drafts/links.ts'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import { TemplateDraftPreview } from './TemplateDraftPreview.tsx'
import css from './CreateEntry.module.css'

type Group = 'remote-mcp' | 'application-template' | 'other-template'
type Directory = { items: ResourceDraftSummary[]; next: string | null; total: number }

function DraftList({
  group,
  history,
  template,
}: {
  group: Group
  history?: boolean
  template: boolean
}) {
  const { t } = useI18n()
  const [cursors, setCursors] = useState<(string | null)[]>([null])
  const [open, setOpen] = useState<string>()
  const before = cursors.at(-1)
  const read = useBusinessRead<Directory>(
    '/api/resource-drafts?resource=' +
      group +
      (history ? '&phase=history' : '') +
      (before ? '&before=' + before : ''),
  )
  if (!read.data) return history && !read.error ? null : <RequestStatus error={read.error} />
  const { items, total, next } = read.data
  if (!items.length && cursors.length === 1)
    return history ? null : <p className={css.notice}>{t('create.drafts.empty')}</p>
  const content = (
    <>
      <ul className={css.drafts}>
        {items.map((row) => (
          <li key={row.id}>
            <details
              open={open === row.id}
              onToggle={(event) => {
                const expanded = event.currentTarget.open
                setOpen((previous) =>
                  expanded ? row.id : previous === row.id ? undefined : previous,
                )
              }}
            >
              <summary>
                {row.title}
                <span className={css.status}>
                  {t(
                    row.status === 'adopted'
                      ? 'create.draft.applied'
                      : row.status === 'discarded'
                        ? 'create.draft.discarded'
                        : 'create.draft.pending',
                  )}
                </span>
              </summary>
              {open === row.id && (
                <div className={css.preview}>
                  <a href={authoringLink(row.targetTeamId, row.origin, row.id)}>
                    {t('business.manual.editTab')} · {row.title}
                  </a>
                  {template && (
                    <TemplateDraftPreview key={row.id + ':' + row.revision} draft={row} />
                  )}
                </div>
              )}
            </details>
          </li>
        ))}
      </ul>
      {(next || cursors.length > 1) && (
        <div className={css.options}>
          {cursors.length > 1 && (
            <button type="button" onClick={() => setCursors((c) => c.slice(0, -1))}>
              {t('continuous.detail.back')}
            </button>
          )}
          {next && (
            <button type="button" onClick={() => setCursors((c) => [...c, next])}>
              {t('resourceDraft.next')}
            </button>
          )}
        </div>
      )}
    </>
  )
  if (history)
    return (
      <details className={css.history}>
        <summary>{t('create.drafts.history', { count: total })}</summary>
        {content}
      </details>
    )
  return content
}
export function ApplicationDrafts({
  group,
  template,
  refresh,
}: {
  group: Group
  template: boolean
  refresh: () => void
}) {
  const { t } = useI18n()
  return (
    <>
      <div className={css.draftsHeader}>
        <h3 className={css.draftsTitle}>{t('create.drafts.title')}</h3>
        <ToolbarIconButton label={t('create.retry')} icon={RefreshCw} onClick={refresh} />
      </div>
      <DraftList group={group} template={template} />
      <DraftList group={group} template={template} history />
    </>
  )
}
