import { useId, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { marketKindLabels, type MarketBrowseKind } from './MarketModuleNavigation.tsx'
import { useI18n } from './i18n/provider.tsx'
import { followMarketLink } from './market-categories/directory-navigation.ts'
import { MarketEntryArt } from './MarketEntryArt.tsx'
import css from './MarketUnifiedList.module.css'
export function MarketCardGrid({ children }: { children: ReactNode }) {
  return <ul className={clsx(css.grid, css.cards)}>{children}</ul>
}

export function MarketEntryCard({
  kind,
  catalogId,
  target,
  title,
  description,
  credit,
  status,
  showKind,
  action,
  open,
  link,
  disabled,
}: {
  kind: MarketBrowseKind
  catalogId?: string
  target: string
  title: string
  description?: string
  status?: ReactNode
  showKind?: boolean
  credit: string
  action?: string
  open: (target: string) => void
  link?: boolean
  disabled?: boolean
}) {
  const { t } = useI18n()
  const label = useId()
  const card = (
    <>
      <span className={css.cardHead}>
        <MarketEntryArt kind={kind} catalogId={catalogId} />
        <span className={css.cardIdentity}>
          <strong className={css.gridTitle}>{title}</strong>
          <span className={css.cardCredit} id={label}>
            {credit}
          </span>
        </span>
      </span>
      {description && <span className={css.gridPitch}>{description}</span>}
      <span className={css.cardFoot}>
        {showKind && kind !== 'all' && (
          <span className={css.cardKind}>{t(marketKindLabels[kind])}</span>
        )}
        {status}
        <span className={css.cardAction}>{action ?? t('market.catalog.official.view')}</span>
      </span>
    </>
  )
  const attributes = {
    className: clsx(css.gridCard, !description && css.compactCard),
    'data-market-target': target,
    'data-catalog-row': catalogId,
    'aria-label': kind === 'teams' ? title : undefined,
    'aria-describedby': kind === 'teams' ? label : undefined,
  }
  return (
    <li data-teloa-catalog-entry={catalogId}>
      {link ? (
        <a
          {...attributes}
          href={target}
          onClick={(event) => followMarketLink(event, () => open(target))}
        >
          {card}
        </a>
      ) : (
        <button {...attributes} type="button" disabled={disabled} onClick={() => open(target)}>
          {card}
        </button>
      )}
    </li>
  )
}

export function MarketDirectoryLayout({ nav, children }: { nav: ReactNode; children: ReactNode }) {
  return (
    <div className={css.directory}>
      <div className={css.directoryNav}>{nav}</div>
      <div className={css.directoryBody}>{children}</div>
    </div>
  )
}

/** 仅展示模板已有声明；切换分类不会创建、安装或启用内容。 */
export function MarketTemplateDetails({
  sections,
}: {
  sections: readonly { id: string; title: string; content: ReactNode }[]
}) {
  const id = useId(),
    [active, setActive] = useState(sections[0]?.id)
  return (
    <section className={css.templateDetails}>
      <nav role="tablist" className={css.detailTabs}>
        {sections.map((section) => (
          <button
            key={section.id}
            type="button"
            role="tab"
            id={id + '-' + section.id}
            aria-selected={active === section.id}
            aria-controls={id + '-panel-' + section.id}
            tabIndex={active === section.id ? 0 : -1}
            onClick={() => setActive(section.id)}
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const index = sections.findIndex((value) => value.id === section.id),
                next =
                  event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? sections.length - 1
                      : (index + (event.key === 'ArrowRight' ? 1 : -1) + sections.length) %
                        sections.length
              setActive(sections[next]!.id)
              document.getElementById(id + '-' + sections[next]!.id)?.focus()
            }}
          >
            {section.title}
          </button>
        ))}
      </nav>
      {sections.map((section) => (
        <div
          key={section.id}
          id={id + '-panel-' + section.id}
          role="tabpanel"
          aria-labelledby={id + '-' + section.id}
          hidden={active !== section.id}
          className={css.detailPanel}
        >
          {section.content}
        </div>
      ))}
    </section>
  )
}
