import { useEffect, useRef } from 'react'
import { Clock3, FileText, Folder, Search, Share2, Star } from 'lucide-react'
import type { LibraryItem, LibraryView } from '@teloa/protocol'
import { EmptyBlock } from '../EmptyState.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { publicationLink } from '../artifacts/publication-requests.ts'
import css from './ResourceManager.module.css'

export function LibraryViews({
  view,
  choose,
}: {
  view: LibraryView
  choose: (view: LibraryView) => void
}) {
  const { t } = useI18n()
  const navigation = useRef<HTMLElement>(null)
  useEffect(() => {
    const nav = navigation.current
    if (!nav) return
    const reveal = () => {
      const current = nav.querySelector('[aria-current="page"]')
      if (!current || !nav.clientWidth) return
      const item = current.getBoundingClientRect(),
        bounds = nav.getBoundingClientRect()
      if (item.left < bounds.left) nav.scrollLeft += item.left - bounds.left
      else if (item.right > bounds.right) nav.scrollLeft += item.right - bounds.right
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(nav)
    return () => observer.disconnect()
  }, [view])
  return (
    <nav ref={navigation} className={css.views} aria-label={t('library.views')}>
      {(
        [
          ['recent', Clock3],
          ['star', Star],
          ['mine', FileText],
          ['local', Folder],
        ] as const
      ).map(([key, Icon]) => (
        <button
          type="button"
          key={key}
          aria-current={view === key ? 'page' : undefined}
          onClick={() => choose(key)}
        >
          <Icon size={16} />
          {t(`library.${key}`)}
        </button>
      ))}
      <a href={publicationLink()}>
        <Share2 size={16} />
        {t('library.publications')}
      </a>
    </nav>
  )
}
export function LibraryList({
  items,
  view,
  query,
  open,
  favorite,
  busy,
  clear,
  browseAll,
  add,
}: {
  items: LibraryItem[]
  view: LibraryView
  query: string
  open: (id: string, version: number) => void
  favorite: (item: LibraryItem) => void
  busy: boolean
  clear: () => void
  browseAll: () => void
  add: () => void
}) {
  const { t, dateTime } = useI18n()
  if (!items.length) {
    const searching = !!query.trim()
    return (
      <div className={css.emptyDetail}>
        <EmptyBlock
          icon={
            searching
              ? Search
              : view === 'recent'
                ? Clock3
                : view === 'star'
                  ? Star
                  : view === 'local' || view === 'space'
                    ? Folder
                    : FileText
          }
          title={t(
            searching
              ? 'library.noMatch'
              : view === 'recent'
                ? 'library.noRecent'
                : 'library.empty',
          )}
          description={
            !searching &&
            t(
              view === 'recent'
                ? 'library.emptyRecent'
                : view === 'star'
                  ? 'library.emptyStar'
                  : view === 'local'
                    ? 'library.emptyLocal'
                    : 'knowledge.manager.emptyDescription',
            )
          }
          actions={
            searching
              ? [{ label: t('library.clear'), onClick: clear }]
              : view === 'recent'
                ? [
                    { label: t('library.browseAll'), onClick: browseAll },
                    { label: t('library.add'), onClick: add, primary: true },
                  ]
                : undefined
          }
        />
      </div>
    )
  }
  return (
    <div className={css.tableScroll}>
      <table aria-label={t('library.views')} className={css.fileTable}>
        <thead>
          <tr>
            <th scope="col">{t('library.name')}</th>
            <th scope="col">{t('library.location')}</th>
            <th scope="col">{t('material.version')}</th>
            <th scope="col">{t('material.updated')}</th>
            <th scope="col">{t('library.visited')}</th>
            <th scope="col">
              <span className={css.srOnly}>{t('library.star')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((row) => (
            <tr key={row.id}>
              <td>
                <button
                  type="button"
                  className={css.fileName}
                  onClick={() => open(row.id, row.latest.version)}
                >
                  <FileText size={16} />
                  <span>{row.latest.title}</span>
                </button>
              </td>
              <td data-label={t('library.location')}>{row.location || '—'}</td>
              <td data-label={t('material.version')}>v{row.latest.version}</td>
              <td data-label={t('material.updated')}>{dateTime(row.latest.createdAt)}</td>
              <td data-label={t('library.visited')}>
                {row.visitedAt ? dateTime(row.visitedAt) : t('library.unvisited')}
              </td>
              <td>
                <button
                  type="button"
                  className={css.favorite}
                  disabled={busy}
                  aria-pressed={row.favorite}
                  aria-label={t(row.favorite ? 'library.unfavorite' : 'library.favorite', {
                    name: row.latest.title,
                  })}
                  onClick={() => favorite(row)}
                >
                  <Star size={16} fill={row.favorite ? 'currentColor' : 'none'} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
