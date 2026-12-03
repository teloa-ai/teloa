import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Boxes, ChevronRight, Search, X } from 'lucide-react'
import type { ResourceRef } from '@teloa/protocol'
type IndustryResourceKind = ResourceRef['kind']
import css from './IndustryResourceBrowser.module.css'
import cards from './market-preparation/PackageResources.module.css'
import { MarketEntryArt } from './MarketEntryArt.tsx'
import { resourceKinds } from './market-categories/catalog-view.ts'
import { useI18n } from './i18n/provider.js'

export const localeKind = {
  'employee-template': 'role',
  skill: 'skill',
  material: 'knowledge',
  application: 'application',
  'data-source': 'data-source',
  'record-type': 'object-type',
  'business-view': 'business-view',
  'business-action': 'business-action',
  dashboard: 'business-configuration',
  'task-template': 'work-template',
  plan: 'plan',
  extension: 'plugin',
} as const
type Resource = {
  id: string
  title: string
  kind: IndustryResourceKind
  version: string
  source?: string
}
/**
 * 目录分组必须覆盖 `industryResourceKinds` 全集：漏掉的类型在左侧一格都点不出来，
 * 资源明明在包里却像不存在。导出出去只为让测试能钉住这条穷尽性，界面之外没有别的调用方。
 */
export const industryBrowserGroups = [
  {
    title: 'market.industry.browser.group.members',
    kinds: ['employee-template', 'skill', 'material'],
  },
  { title: 'market.industry.browser.group.tools', kinds: ['application', 'extension'] },
  { title: 'market.industry.browser.group.work', kinds: ['data-source', 'task-template', 'plan'] },
  {
    title: 'market.industry.browser.group.business',
    kinds: ['record-type', 'business-view', 'business-action', 'dashboard'],
  },
] as const

/** 模板声明与空间实例复用浏览结构，各自提供真实状态和可用操作。 */
/** kindLabel 让已加入的方案页按市场标签称呼类型（同事、扩展、连接…）；initialSelectedId 从别处带着某一项进来时先选中它，列表仍是全部。 */
export function IndustryResourceBrowser<T extends Resource>({
  resources,
  render,
  status,
  showCategories = true,
  asCards = false,
  title,
  kindLabel: customKindLabel,
  initialSelectedId,
}: {
  resources: readonly T[]
  render: (resource: T) => ReactNode
  status?: (resource: T) => string
  showCategories?: boolean
  asCards?: boolean
  title?: string | undefined
  kindLabel?: ((kind: IndustryResourceKind) => string) | undefined
  initialSelectedId?: string | undefined
}) {
  const { t } = useI18n()
  const kindLabel =
    customKindLabel ??
    ((value: IndustryResourceKind) =>
      t(`market.industry.resource.${localeKind[value]}` as Parameters<typeof t>[0]))
  const [kind, setKind] = useState<IndustryResourceKind | 'all'>('all')
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const previewId = useId()
  const [selectedId, setSelectedId] = useState(
    resources.some((row) => row.id === initialSelectedId) ? initialSelectedId : resources[0]?.id,
  )
  const rows = resources.filter(
    (row) =>
      (kind === 'all' || row.kind === kind) &&
      row.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  )
  const selected = rows.find((row) => row.id === selectedId) ?? rows[0]
  const count = (kind: IndustryResourceKind) => resources.filter((row) => row.kind === kind).length
  function moveCard(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const list = event.currentTarget.parentElement
    if (
      !list ||
      !['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)
    )
      return
    const columns = getComputedStyle(list).gridTemplateColumns.split(' ').length
    const rtl = getComputedStyle(list).direction === 'rtl' ? -1 : 1
    const offsets: Record<string, number> = {
      ArrowRight: rtl,
      ArrowLeft: -rtl,
      ArrowDown: columns,
      ArrowUp: -columns,
    }
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? rows.length - 1
          : Math.max(0, Math.min(rows.length - 1, index + offsets[event.key]!))
    event.preventDefault()
    setSelectedId(rows[next]!.id)
    list.querySelectorAll<HTMLButtonElement>('[role="option"]')[next]?.focus()
  }
  const layout = asCards ? cards : css
  return (
    <div
      className={asCards ? cards.browser : showCategories ? css.browser : css.browserWithoutTree}
    >
      {showCategories && !asCards && (
        <div className={css.tree} role="group" aria-label={t('market.industry.browser.categories')}>
          <button
            type="button"
            aria-label={t('market.industry.browser.allCount', { count: resources.length })}
            aria-pressed={kind === 'all'}
            onClick={() => setKind('all')}
          >
            <Boxes size={16} />
            {t('common.all')} · {resources.length}
          </button>
          {industryBrowserGroups.map((group) => (
            <section key={group.title}>
              <h4>{t(group.title)}</h4>
              {group.kinds.map((value) => {
                const label = kindLabel(value) + ' · ' + count(value)
                return (
                  <button
                    type="button"
                    key={value}
                    aria-label={label}
                    aria-pressed={kind === value}
                    onClick={() => setKind(value)}
                  >
                    {label}
                  </button>
                )
              })}
            </section>
          ))}
        </div>
      )}
      <div className={layout.main}>
        <div className={layout.toolbar}>
          {showCategories && (
            <select
              className={layout.compactFilter}
              aria-label={t('market.industry.browser.categories')}
              value={kind}
              onChange={(event) => setKind(event.target.value as typeof kind)}
            >
              <option value="all">
                {t('market.industry.browser.allCount', { count: resources.length })}
              </option>
              {industryBrowserGroups.map((group) => (
                <optgroup key={group.title} label={t(group.title)}>
                  {group.kinds.map((value) => (
                    <option key={value} value={value}>
                      {kindLabel(value)} · {count(value)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
          {(!asCards || query) && (
            <strong
              aria-live={asCards ? 'polite' : undefined}
              className={showCategories && !query && !title ? css.desktopCount : undefined}
            >
              {title ??
                (kind === 'all' ? t('market.industry.browser.allResources') : kindLabel(kind))}{' '}
              · {rows.length}
            </strong>
          )}
          <div className={asCards ? cards.search : css.searchWrapper}>
            {asCards && <Search size={16} aria-hidden="true" />}
            <input
              ref={search}
              type={asCards ? 'search' : 'text'}
              aria-label={t('market.industry.browser.searchAria')}
              placeholder={t('market.industry.browser.search')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {asCards && query && (
              <button
                type="button"
                aria-label={t('market.search.clear')}
                onClick={() => {
                  setQuery('')
                  search.current?.focus()
                }}
              >
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        <div className={layout.workbench}>
          <div
            className={layout.list}
            role="listbox"
            aria-controls={asCards ? previewId : undefined}
            aria-label={t('market.industry.browser.list')}
          >
            {rows.map((resource, index) => (
              <button
                type="button"
                role="option"
                aria-selected={selected?.id === resource.id}
                className={layout.resource}
                tabIndex={asCards ? (selected?.id === resource.id ? 0 : -1) : undefined}
                onKeyDown={asCards ? (event) => moveCard(event, index) : undefined}
                key={resource.id}
                onClick={() => setSelectedId(resource.id)}
              >
                {asCards && (
                  <MarketEntryArt
                    kind={resourceKinds[resource.kind]}
                    className={cards.resourceArt}
                  />
                )}
                <span>
                  <strong>{resource.title}</strong>
                  <small>
                    {kindLabel(resource.kind)} · v{resource.version}
                  </small>
                </span>
                {status && <em>{status(resource)}</em>}
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            ))}
            {!rows.length && (
              <p className={layout.empty} role={asCards ? 'status' : undefined}>
                {query
                  ? t('market.industry.browser.noMatch')
                  : t('market.industry.browser.emptyKind', {
                      kind:
                        kind === 'all' ? t('market.industry.browser.resources') : kindLabel(kind),
                    })}
              </p>
            )}
          </div>
          <section
            hidden={asCards && !selected}
            id={asCards ? previewId : undefined}
            tabIndex={asCards && selected ? 0 : undefined}
            className={layout.preview}
            aria-label={t('market.industry.browser.preview')}
          >
            {selected ? (
              <>
                <header>
                  {asCards ? (
                    <>
                      <h2>{selected.title}</h2>
                      <small>
                        {[kindLabel(selected.kind), selected.source, 'v' + selected.version]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </>
                  ) : (
                    <>
                      <span>{kindLabel(selected.kind)}</span>
                      <strong>{selected.title}</strong>
                      <small>
                        v{selected.version}
                        {status && ' · ' + status(selected)}
                      </small>
                    </>
                  )}
                </header>
                <div className={layout.body} data-resource-id={selected.id}>
                  {render(selected)}
                </div>
              </>
            ) : (
              <div className={css.previewEmpty}>
                <strong>{t('market.industry.browser.select')}</strong>
                <p>{t('market.industry.browser.selectHelp')}</p>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
