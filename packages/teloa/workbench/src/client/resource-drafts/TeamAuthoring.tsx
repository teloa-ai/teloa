import { useState } from 'react'
import { ArrowUpRight, FilePenLine, RefreshCw } from 'lucide-react'
import type {
  CreateResourceDraft,
  ResourceDraftReceipt,
  ResourceDraftSummary,
  TeamDetail,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { authoringLink } from './links.ts'
import { DraftReader } from './Editor.tsx'
import css from './BusinessBuilderDirectory.module.css'
import fields from './BusinessSetupManualEditor.module.css'

export default function TeamAuthoring({
  scope,
  team,
  origin,
  id,
  revision,
}: {
  scope: string
  team: string | null
  origin: CreateResourceDraft['origin']
  id: string | null
  revision: number
}) {
  const { t, dateTime } = useI18n(),
    [local, tick] = useState(0),
    [before, setBefore] = useState<string>(),
    [title, setTitle] = useState('')
  const write = useWorkbenchWrite(scope + ':' + (team ?? 'new'), 'resource-draft'),
    root = '/api/resource-drafts'
  const teams = useBusinessRead<{ teams: Pick<TeamDetail, 'id' | 'name' | 'isExample'>[] }>(
    !team && !id ? '/api/teams' : null,
    revision,
    true,
  )
  const [destination, chooseDestination] = useState('')
  const { data, error } = useBusinessRead<{ items: ResourceDraftSummary[]; next: string | null }>(
    root + '?team=' + (team ?? 'new') + (before ? '&before=' + before : ''),
    revision + local,
    true,
  )
  const refresh = () => tick((n) => n + 1)
  async function create() {
    const target = team ?? (destination || null)
    const result = await write.send<ResourceDraftReceipt>(root, {
      teamId: target,
      origin,
      title: title.trim(),
      source: { kind: 'manual', document: '' },
    })
    if (result) {
      setTitle('')
      refresh()
      location.hash = authoringLink(target, origin, result.id)
    }
  }
  if (id)
    return (
      <>
        <a href={authoringLink(team, origin)}>{t('business.builder.directory')}</a>
        <DraftReader
          key={id}
          scope={scope}
          team={team}
          id={id}
          revision={revision + local}
          refresh={refresh}
        />
      </>
    )
  return (
    <section className={css.directory}>
      <header>
        <h2>{team ? t('business.builder.title') : t('resourceDraft.team')}</h2>
        <button
          type="button"
          aria-label={t('business.records.refresh')}
          onClick={() => {
            setBefore(undefined)
            refresh()
          }}
        >
          <RefreshCw size={16} />
        </button>
      </header>
      <form
        className={fields.editor}
        onSubmit={(e) => {
          e.preventDefault()
          void create()
        }}
      >
        <label>
          {t('resourceDraft.name')}
          <input value={title} maxLength={240} onChange={(e) => setTitle(e.target.value)} />
        </label>
        {!team && (
          <label>
            {t('resourceDraft.target')}
            <select
              value={destination}
              disabled={write.busy}
              onChange={(e) => chooseDestination(e.target.value)}
            >
              <option value="">{t('resourceDraft.newTeam')}</option>
              {teams.data?.teams
                .filter((row) => !row.isExample)
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        {teams.error && <RequestStatus error={teams.error} />}
        <button type="submit" disabled={write.busy || !title.trim()}>
          {t('resourceDraft.create')}
        </button>
      </form>
      {write.error && <p role="alert">{write.error}</p>}
      {!data ? (
        <RequestStatus error={error} />
      ) : (
        <div className={css.cards}>
          {data.items.map((row) => (
            <article className={css.draftCard} key={row.id}>
              <a className={css.item} href={authoringLink(team, origin, row.id)}>
                <span className={css.tile}>
                  <FilePenLine size={17} />
                </span>
                <span className={css.copy}>
                  <strong>{row.title}</strong>
                  <small>
                    {row.status === 'adopted'
                      ? t('resourceDraft.applied')
                      : row.status === 'discarded'
                        ? t('business.builder.discard')
                        : t('business.manual.editTab')}{' '}
                    · v{row.revision}
                  </small>
                </span>
                <ArrowUpRight size={16} />
              </a>
              <footer className={css.footer}>
                <time>{dateTime(row.updatedAt)}</time>
              </footer>
            </article>
          ))}
          {data.next && (
            <button type="button" onClick={() => setBefore(data.next!)}>
              {t('resourceDraft.next')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
