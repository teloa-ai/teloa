import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { ResourceDraftSummary } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { authoringLink } from './links.ts'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import { TemplateDraftPreview } from '../applications/TemplateDraftPreview.tsx'
import css from '../applications/CreateEntry.module.css'

type Group = 'remote-mcp' | 'application-template' | 'other-template' | 'employee-template'
type Directory = { items: ResourceDraftSummary[]; next: string | null; total: number }

function useDraftDirectory(group: Group, team: string | undefined, history = false) {
  const [cursors, setCursors] = useState<(string | null)[]>([null])
  const before = cursors.at(-1)
  const read = useBusinessRead<Directory>(
    '/api/resource-drafts?resource=' +
      group +
      (team ? '&team=' + encodeURIComponent(team) : '') +
      (history ? '&phase=history' : '') +
      (before ? '&before=' + encodeURIComponent(before) : ''),
  )
  return { read, cursors, setCursors }
}

function DraftList({
  directory: { read, cursors, setCursors },
  history,
  template,
}: {
  directory: ReturnType<typeof useDraftDirectory>
  history?: boolean
  template: boolean
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState<string>()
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
export function EntryDrafts({
  group,
  team,
  template,
  refresh,
  ready = true,
}: {
  group: Group
  team?: string | undefined
  template: boolean
  refresh: () => void
  ready?: boolean
}) {
  const { t } = useI18n()
  const active = useDraftDirectory(group, team)
  const history = useDraftDirectory(group, team, true)
  return (
    <>
      <div className={css.draftsHeader}>
        <h3 className={css.draftsTitle}>{t('create.drafts.title')}</h3>
        <ToolbarIconButton label={t('create.retry')} icon={RefreshCw} onClick={refresh} />
      </div>
      {ready ? <DraftList directory={active} template={template} /> : <RequestStatus />}
      {ready && (active.read.data || active.read.error) && (
        <DraftList directory={history} template={template} history />
      )}
    </>
  )
}
