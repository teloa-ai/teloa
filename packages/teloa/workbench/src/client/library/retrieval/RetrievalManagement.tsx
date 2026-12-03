import { optionLabel } from '../../display/option-label.ts'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { MaterialIndexEntry, MaterialSearchReceipt, TeamDetail } from '@teloa/protocol'
import { ContextDrawer } from '../../ContextDrawer.tsx'
import { RequestStatus, scopePath, useBusinessRead } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { teamRequest } from '../../teams-client.ts'
import { useSurfacePress } from '../../use-surface-press.ts'
import { scopedLibraryLink } from '../scoped-route.ts'
import { useMaterialPages } from './search-registration.ts'
import { KeywordTrial } from './KeywordTrial.tsx'
import css from './LocalRetrieval.module.css'

type TeamOption = Pick<TeamDetail, 'id' | 'name' | 'isExample'>
export function RetrievalManagement({
  team,
  employee = null,
  revision,
  close,
}: {
  team?: string
  employee?: string | null
  revision: number
  close: () => void
}) {
  const { t } = useI18n()
  const [choice, setChoice] = useState('')
  const [refresh, setRefresh] = useState(0)
  const current = revision + refresh
  const teams = useBusinessRead<{ teams: TeamOption[] }>(team ? null : '/api/teams', current)
  const options = teams.data?.teams.filter((option) => !option.isExample)
  const selected = team ?? choice
  const permitted = !!team || !!options?.some((option) => option.id === selected)
  const retry = () => setRefresh((n) => n + 1)
  return (
    <ContextDrawer title={t('retrieval.keyword.manager')} padded close={close}>
      {!team && (
        <label>
          {t('material.team')}{' '}
          <select
            aria-label={t('material.chooseTeam')}
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
          >
            <option value="">{t('material.chooseTeam')}</option>
            {options?.map((option) => (
              <option key={option.id} value={option.id}>
                {optionLabel(
                  option,
                  options,
                  (row) => row.name,
                  (row) => row.id,
                )}
              </option>
            ))}
          </select>
        </label>
      )}
      {!team && !teams.data && (
        <>
          <RequestStatus error={teams.error} />
          {teams.error && (
            <button type="button" onClick={retry}>
              {t('common.retry')}
            </button>
          )}
        </>
      )}
      {selected && (
        <KeywordIndex
          key={selected + '/' + employee}
          team={selected}
          employee={employee}
          permitted={permitted}
          revision={current}
          refresh={retry}
          close={close}
        />
      )}
    </ContextDrawer>
  )
}

function KeywordIndex({
  team,
  employee,
  permitted,
  revision,
  refresh,
  close,
}: {
  team: string
  employee: string | null
  permitted: boolean
  revision: number
  refresh: () => void
  close: () => void
}) {
  const { t } = useI18n()
  const root = '/api/teams/' + encodeURIComponent(team) + '/materials'
  const index = useMaterialPages<MaterialIndexEntry>(
    permitted ? scopePath(root + '/search-status', employee) : null,
    revision,
  )
  const rows = permitted && index.fresh ? index.rows : undefined
  const enrolled = rows?.filter((row) => row.passages !== null)
  const disclosure = useSurfacePress(root + '/' + (employee ?? 'owner'))
  function pressSummary(event: PointerEvent<HTMLElement>) {
    const menu = event.currentTarget.closest('details')
    if (!menu) return
    const open = !menu.open
    disclosure.begin(event, () => {
      if (menu.isConnected) menu.open = open
    })
  }
  const [limit, setLimit] = useState(40)
  const active = useRef<AbortController | null>(null)
  const [operation, setOperation] = useState<'index' | 'enrollment' | null>(null)
  const [result, setResult] = useState<'done' | 'review' | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  async function write(
    kind: 'index' | 'enrollment',
    action: (signal: AbortSignal) => Promise<void>,
  ) {
    if (employee || !rows || active.current) return
    const controller = new AbortController()
    active.current = controller
    setOperation(kind)
    setResult(null)
    try {
      await action(controller.signal)
      controller.signal.throwIfAborted()
      setResult('done')
    } catch {
      if (!controller.signal.aborted) setResult('review')
    } finally {
      if (active.current === controller) {
        active.current = null
        if (!controller.signal.aborted) {
          setOperation(null)
          refresh()
        }
      }
    }
  }
  function rebuild(menu: HTMLDetailsElement | null) {
    if (!menu?.isConnected || !enrolled?.length) return
    menu.open = false
    return write('index', async (signal) => {
      // Rebuild only the editions the owner reviewed. The server rechecks each before touching the index.
      for (const row of enrolled) {
        signal.throwIfAborted()
        const receipt = await teamRequest<
          Pick<MaterialIndexEntry, 'documentId' | 'digest' | 'version' | 'passages'>
        >(
          root + '/' + row.documentId + '/versions/' + row.version + '/search-index',
          'PUT',
          { digest: row.digest },
          signal,
        )
        if (
          receipt.documentId !== row.documentId ||
          receipt.version !== row.version ||
          receipt.digest !== row.digest ||
          (receipt.passages ?? 0) < 1 ||
          !Number.isSafeInteger(receipt.passages)
        )
          throw new Error('Unconfirmed index rebuild')
      }
    })
  }
  function changeEnrollment(row: MaterialIndexEntry) {
    const searchable = row.passages === null
    return write('enrollment', async (signal) => {
      const receipt = await teamRequest<MaterialSearchReceipt>(
        root + '/' + row.documentId + '/search-status',
        'PUT',
        {
          expectedVersion: row.version,
          expectedRevision: row.useRevision,
          searchable,
        },
        signal,
      )
      if (
        receipt.documentId !== row.documentId ||
        receipt.version !== row.version ||
        receipt.searchable !== searchable
      )
        throw new Error('Unconfirmed search enrollment')
    })
  }
  function cancel() {
    active.current?.abort()
    active.current = null
    setOperation(null)
    setResult('review')
    refresh()
  }
  return (
    <>
      <section
        {...disclosure.surface}
        className={`${css.panel} ${css.compact} ${css.search}`}
        aria-label={t('retrieval.keyword.title')}
        data-retrieval-resources
      >
        <header className={css.searchHeader}>
          <div className={css.searchIntro}>
            <strong>{t('retrieval.keyword.title')}</strong>
            {enrolled && (
              <span className={css.count} role="status">
                {t('retrieval.resources.counts', { sources: enrolled.length })}
              </span>
            )}
          </div>
          <div className={css.searchTools}>
            <button type="button" className={css.button} onClick={refresh}>
              {t('collaboration.action.refresh')}
            </button>
            {operation === 'index' ? (
              <button type="button" className={css.button} onClick={cancel}>
                {t('retrieval.resources.cancel')}
              </button>
            ) : (
              !employee && (
                <details className={css.more} hidden={!enrolled?.length}>
                  <summary onPointerDown={pressSummary}>{t('retrieval.resources.more')}</summary>
                  <div className={css.moreMenu} data-teloa-menu-surface>
                    <button
                      type="button"
                      className={css.menuItem}
                      disabled={!!operation || !enrolled?.length}
                      onPointerDown={(event) => {
                        // Keep the editions under the pointer if a refresh hides the menu.
                        const menu = event.currentTarget.closest('details')
                        disclosure.begin(event, () => void rebuild(menu))
                      }}
                      onClick={(event) => void rebuild(event.currentTarget.closest('details'))}
                    >
                      {t('retrieval.resources.rebuild')}
                    </button>
                  </div>
                </details>
              )
            )}
          </div>
        </header>
        {result && (
          <p role={result === 'review' ? 'alert' : 'status'}>
            {t(result === 'review' ? 'retrieval.keyword.review' : 'status.completed')}
          </p>
        )}
        {index.error && (
          <p role="alert">
            {t('library.sourceReadFailed')}{' '}
            <button type="button" onClick={refresh}>
              {t('common.retry')}
            </button>
          </p>
        )}
        {!rows && !index.error && permitted && <RequestStatus />}
        <details className={css.management}>
          <summary>{t('retrieval.resources.statusList')}</summary>
          {rows && (
            <>
              {!rows.length && <p>{t('library.empty')}</p>}
              <ul className={css.rows}>
                {rows.slice(0, limit).map((row) => (
                  <li className={css.row} key={row.documentId}>
                    <span className={css.rowText}>
                      <a href={scopedLibraryLink(team, employee, row)} onClick={close}>
                        {row.title} · v{row.version}
                      </a>
                      {' · '}
                      {t(
                        row.passages === null
                          ? 'retrieval.index.excluded'
                          : row.passages === 0
                            ? 'retrieval.keyword.missing'
                            : 'retrieval.index.ready',
                      )}
                    </span>
                    {!employee && (
                      <button
                        type="button"
                        className={css.button}
                        disabled={!!operation}
                        onClick={() => void changeEnrollment(row)}
                      >
                        {t(
                          row.passages === null
                            ? 'retrieval.resources.enroll'
                            : 'retrieval.resources.remove',
                        )}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {rows.length > limit && (
                <button type="button" onClick={() => setLimit((n) => n + 40)}>
                  {t('plan.directory.more')}
                </button>
              )}
            </>
          )}
          <details className={css.info} hidden={!enrolled?.length}>
            <summary onPointerDown={pressSummary}>{t('retrieval.resources.details')}</summary>
            {!!enrolled?.length && (
              <>
                <ul>
                  {enrolled.slice(0, limit).map((row) => (
                    <li key={row.documentId}>
                      {row.title} · v{row.version} ·{' '}
                      {t('retrieval.resources.chunks', { count: row.passages! })}
                    </li>
                  ))}
                </ul>
                <p>
                  {t('retrieval.resources.totalChunks', {
                    chunks: enrolled.reduce((count, row) => count + row.passages!, 0),
                  })}
                </p>
              </>
            )}
          </details>
        </details>
      </section>
      <KeywordTrial
        team={team}
        employee={employee}
        revision={revision}
        enabled={!!enrolled?.length}
        close={close}
      />
    </>
  )
}
