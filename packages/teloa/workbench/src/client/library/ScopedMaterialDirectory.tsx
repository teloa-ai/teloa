import { useLayoutEffect, useRef, useState } from 'react'
import { FileText } from 'lucide-react'
import type { FixedMaterialRef } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { scopedLibraryLink } from './scoped-route.ts'
import css from './ResourceManager.module.css'

type Hit = FixedMaterialRef & { title: string; excerpt?: string }
type PendingRow = Pick<FixedMaterialRef, 'documentId' | 'version'> & { height: number }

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
  const body = useRef<HTMLTableSectionElement>(null)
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
      <div className={css.tableScroll}>
        <table className={css.fileTable} aria-label={t('library.views')} aria-busy={!data}>
          <thead>
            <tr>
              <th>{t('library.name')}</th>
              <th>{t('material.version')}</th>
            </tr>
          </thead>
          <tbody ref={body}>
            {(data?.items ?? pendingRows).map((row) => (
              <tr
                key={row.documentId + '/' + row.version}
                style={'height' in row ? { height: row.height } : undefined}
              >
                <td className={css.scopedMaterialCell}>
                  <a href={scopedLibraryLink(team, employee, row)}>
                    <FileText size={16} aria-hidden="true" />
                    {'title' in row ? row.title : t('library.loading')}
                  </a>
                  {'excerpt' in row && row.excerpt && <p>{row.excerpt}</p>}
                </td>
                <td>{data && 'v' + row.version}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data?.items.length === 0 && <p>{t('library.empty')}</p>}
      {back && <button onClick={back}>{t('library.back')}</button>}
      {next && <button onClick={() => more(next)}>{t('plan.directory.more')}</button>}
    </>
  )
}
