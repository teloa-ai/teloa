import { useState } from 'react'
import {
  versionKey,
  type TeamConfigurationEntry,
  type TeamConfigurationRecord,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import { RequestStatus, useBusinessRead } from './read.tsx'
import css from './TeamConfigurationHistory.module.css'
import business from './BusinessPage.module.css'

function PackageReceipt({
  receipt,
}: {
  receipt: Extract<TeamConfigurationRecord, { kind: 'adoption' }>
}) {
  const { t } = useI18n(),
    [limit, setLimit] = useState(30)
  return (
    <>
      <p>
        {receipt.source}/{receipt.key} · v{receipt.version}
      </p>
      <p>
        <code>{receipt.digest}</code>
      </p>
      {!receipt.complete && <p className={css.notice}>{t('teamConfiguration.history.partial')}</p>}
      <h4>
        {t('teamConfiguration.layer.package-layout')} · {receipt.resources.length}
      </h4>
      <ul className={css.changes}>
        {receipt.resources.slice(0, limit).map((r) => (
          <li key={versionKey(r)}>
            <div className={css.header}>
              <strong>{r.title}</strong>
              <span>
                {t(
                  r.added ? 'teamConfiguration.history.added' : 'teamConfiguration.history.reused',
                )}
              </span>
            </div>
            <details>
              <summary>{t('teamConfiguration.history.resourceDetails')}</summary>
              <p>
                <code>{versionKey(r)}</code>
              </p>
              <p>
                <code>{r.digest}</code>
              </p>
              {r.dependencies.length > 0 && (
                <ul>
                  {r.dependencies.map((d) => (
                    <li key={d.name}>
                      <span>{d.name}</span> · <code>{versionKey(d.resource)}</code>
                    </li>
                  ))}
                </ul>
              )}
            </details>
          </li>
        ))}
      </ul>
      {receipt.resources.length > limit && (
        <button type="button" onClick={() => setLimit((n) => n + 30)}>
          {t('teamConfiguration.moreDifferences', { count: receipt.resources.length - limit })}
        </button>
      )}
    </>
  )
}

function DisplayComparison({
  record,
}: {
  record: Extract<TeamConfigurationRecord, { kind: 'presentation' }>
}) {
  const { t } = useI18n()
  return (
    <>
      <p>
        {record.source}/{record.key} · v{record.version}
      </p>
      {record.matches && <p>{t('teamConfiguration.same')}</p>}
      <ul className={css.changes}>
        <li>
          <div className={css.header}>
            <strong>{record.title}</strong>
            <span>{t('presentation.settings')}</span>
          </div>
          <details>
            <summary>{t('teamConfiguration.details')}</summary>
            <div className={css.values}>
              {(['current', 'selected'] as const).map((side) => (
                <section key={side}>
                  <h5>
                    {t(
                      side === 'current' ? 'teamConfiguration.current' : 'teamConfiguration.target',
                    )}{' '}
                    · v{record[side].revision}
                  </h5>
                  <pre>{JSON.stringify(record[side].settings, null, 2)}</pre>
                </section>
              ))}
            </div>
          </details>
        </li>
      </ul>
    </>
  )
}

export default function TeamConfigurationHistory({
  team,
  name,
  selected,
  select,
  close,
  revision,
}: {
  team: string
  name: string
  selected: string | null
  select: (entry: string) => void
  close: () => void
  revision: number
}) {
  const { t, dateTime } = useI18n()
  const path = '/api/teams/' + team + '/configuration-history'
  const [refresh, setRefresh] = useState(0),
    [attempt, recompare] = useState(0)
  const history = useDirectoryPages<TeamConfigurationEntry>(path, revision + refresh, {
    preserveVisibleRange: true,
    cursorParameter: 'before',
  })
  const detail = useBusinessRead<TeamConfigurationRecord>(
    selected ? path + '/' + encodeURIComponent(selected) : null,
    revision + refresh + attempt,
  )
  return (
    <ContextDrawer title={t('teamConfiguration.title')} close={close}>
      <div className={business.resourceDrawer}>
        <section
          className={css.panel}
          aria-label={t('teamConfiguration.title')}
          data-team-configuration-history={team}
        >
          <header className={css.header}>
            <p>{name}</p>
            <button
              type="button"
              disabled={!history.fresh && !history.error}
              onClick={() => setRefresh((n) => n + 1)}
            >
              {t('teamConfiguration.refresh')}
            </button>
          </header>
          <p>{t('teamConfiguration.history.scope')}</p>
          {history.error && <RequestStatus error={history.error} />}
          {!history.page && !history.error && <p role="status">{t('teamConfiguration.loading')}</p>}
          {history.page && (
            <>
              {history.page.items.length === 0 && <p>{t('teamConfiguration.empty')}</p>}
              <ol className={css.revisions}>
                {history.page.items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-pressed={selected === item.id}
                      onClick={() => select(item.id)}
                    >
                      <span>
                        {t(
                          item.kind === 'adoption'
                            ? 'teamConfiguration.history.adoption'
                            : 'presentation.settings',
                        )}{' '}
                        · {item.title} · v{item.revision ?? item.version}
                      </span>
                      <time dateTime={item.createdAt}>
                        {dateTime(item.createdAt, { dateStyle: 'short', timeStyle: 'medium' })}
                      </time>
                    </button>
                  </li>
                ))}
              </ol>
              {history.page.next && (
                <button
                  type="button"
                  disabled={!history.fresh || history.loadingMore}
                  onClick={() => void history.more()}
                >
                  {t('teamConfiguration.more')}
                </button>
              )}
            </>
          )}
          {selected && (
            <section key={selected} className={css.comparison} data-configuration-entry={selected}>
              <header className={css.header}>
                <h3>
                  {t(
                    detail.data?.kind === 'adoption'
                      ? 'teamConfiguration.history.adoption'
                      : 'teamConfiguration.target',
                  )}
                </h3>
                <button
                  type="button"
                  disabled={!detail.data && !detail.error}
                  onClick={() => recompare((n) => n + 1)}
                >
                  {t('teamConfiguration.recompare')}
                </button>
              </header>
              {detail.data ? (
                detail.data.kind === 'adoption' ? (
                  <PackageReceipt receipt={detail.data} />
                ) : (
                  <DisplayComparison record={detail.data} />
                )
              ) : (
                <RequestStatus error={detail.error} />
              )}
            </section>
          )}
        </section>
      </div>
    </ContextDrawer>
  )
}
