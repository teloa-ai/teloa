import { useLayoutEffect, useRef, useState } from 'react'
import { FileText } from 'lucide-react'
import type { FixedMaterialRef, MaterialExcerptRange } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { scopedLibraryLink } from './scoped-route.ts'
import { useMousePress } from '../use-mouse-press.ts'
import css from './ResourceManager.module.css'

type Hit = FixedMaterialRef & {
  title: string
  excerpt?: string
  range?: MaterialExcerptRange | null
}
type PendingRow = Pick<FixedMaterialRef, 'documentId' | 'version'> & { height: number }

function ExcerptLink({ row, edition }: { row: Hit | PendingRow; edition: string }) {
  const { t } = useI18n()
  const mouse = useMousePress()
  const selected = useRef<{ href: string; height: number } | null>(null)
  const hit = 'excerpt' in row && row.excerpt ? row : null
  const href = hit?.range
    ? edition + '&passage=' + hit.range.start + '-' + hit.range.end + '&digest=' + hit.digest
    : undefined
  const retained = 'height' in row ? selected.current : null
  if (!href && !retained) return hit ? <p>{hit.excerpt}</p> : null
  function remember(link: HTMLAnchorElement) {
    if (href) selected.current = { href, height: link.getBoundingClientRect().height }
  }
  return (
    <p>
      <a
        className={css.passageLink}
        href={href ?? retained?.href}
        style={retained ? { minHeight: retained.height } : undefined}
        tabIndex={hit ? undefined : -1}
        aria-label={hit ? t('retrieval.trial.excerpt', { title: hit.title }) : undefined}
        {...mouse}
        onFocus={(event) => remember(event.currentTarget)}
        onBlur={() => {
          selected.current = null
        }}
        onPointerDown={(event) => {
          mouse.onPointerDown(event)
          remember(event.currentTarget)
        }}
        onClick={(event) => {
          if (!href && !selected.current) event.preventDefault()
          selected.current = null
        }}
        onPointerCancel={() => {
          selected.current = null
        }}
      >
        {hit?.excerpt ?? t('library.loading')}
      </a>
    </p>
  )
}

export function ScopedMaterialDirectory({
  path,
  revision,
  team,
  employee,
  back,
  more,
}: {
  path: string
  revision: number
  team: string
  employee: string | null
  back: (() => void) | null
  more: (next: string) => void
}) {
  const { t } = useI18n()
  const { data, error } = useBusinessRead<{ items: Hit[]; next: string | null }>(path, revision)
  const titleMouse = useMousePress()
  const body = useRef<HTMLTableSectionElement>(null)
  const pressed = useRef<string | null>(null)
  const [pendingRows, setPendingRows] = useState<PendingRow[]>([])

  // The parent remounts on a different scope or query. Keep only click targets and row geometry
  // through a recheck, so titles and excerpts disappear until the server grants access again.
  useLayoutEffect(() => {
    if (data && body.current) {
      const rows = body.current.rows
      setPendingRows(
        data.items.map(({ documentId, version }, index) => ({
          documentId,
          version,
          height: rows.item(index)?.getBoundingClientRect().height ?? 0,
        })),
      )
    } else if (error) {
      setPendingRows([])
    }
  }, [data, error])

  if (error || (!data && !pendingRows.length)) return <RequestStatus error={error} />
  const next = data?.next
  return (
    <>
      <h2>{t(employee ? 'material.employeeLibrary' : 'material.team')}</h2>
      <div className={css.tableScroll} data-material-recheck={data ? undefined : 'pending'}>
        {!data && (
          <div className={css.scopedMaterialLoading}>
            <RequestStatus />
          </div>
        )}
        <table
          key="editions"
          className={css.fileTable}
          aria-label={t('library.views')}
          aria-hidden={!data || undefined}
        >
          <thead>
            <tr>
              <th>{t('library.name')}</th>
              <th>{t('material.version')}</th>
            </tr>
          </thead>
          <tbody ref={body}>
            {(data?.items ?? pendingRows).map((row) => {
              const key = row.documentId + '/' + row.version
              return (
                <tr key={key} style={'height' in row ? { height: row.height } : undefined}>
                  <td className={css.scopedMaterialCell}>
                    <a
                      href={
                        data || pressed.current === key
                          ? scopedLibraryLink(team, employee, row)
                          : undefined
                      }
                      tabIndex={data ? undefined : -1}
                      {...titleMouse}
                      onPointerDown={(event) => {
                        pressed.current = data ? key : null
                        if (data) titleMouse.onPointerDown(event)
                      }}
                      onClick={(event) => {
                        if (!data && pressed.current !== key) event.preventDefault()
                        pressed.current = null
                      }}
                      onPointerCancel={() => {
                        pressed.current = null
                      }}
                    >
                      <FileText size={16} aria-hidden="true" />
                      {'title' in row ? row.title : t('library.loading')}
                    </a>
                    <ExcerptLink row={row} edition={scopedLibraryLink(team, employee, row)} />
                  </td>
                  <td>{data && 'v' + row.version}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {data?.items.length === 0 && <p>{t('library.empty')}</p>}
      {back && <button onClick={back}>{t('library.back')}</button>}
      {next && <button onClick={() => more(next)}>{t('plan.directory.more')}</button>}
    </>
  )
}
