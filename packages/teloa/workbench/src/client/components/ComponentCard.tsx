import { useId, type ReactNode } from 'react'
import { IconChevronDownOutlineRegular } from '../conversation/primitives/icons/index.tsx'
import css from './PluginInventorySettingsTab.module.css'

/** Display an entry identity without the composition-only `include:` marker. */
function entrySubtitle(entryId: string): string {
  return entryId.replace(/^include:/, '')
}

/** Whether a card shows its entry id: the id exists and, without its `include:` marker, differs from the title. */
function idAddsToTitle(entryId: string | null, title: string): entryId is string {
  return entryId !== null && entrySubtitle(entryId) !== title
}

/** One expandable plugin card; the caller owns the trailing status content. */
export function ComponentCard({
  rowKey,
  moduleName,
  title,
  description,
  entryId,
  trailing,
  ariaLabel,
  failed,
  expanded,
  onToggle,
  children,
}: {
  readonly rowKey: string
  readonly moduleName: string
  readonly title: string
  readonly description: string | undefined
  readonly entryId: string | null
  readonly trailing: ReactNode
  readonly ariaLabel: string
  readonly failed: boolean
  readonly expanded: string | null
  readonly onToggle: (key: string) => void
  readonly children: ReactNode
}): ReactNode {
  const open = expanded === rowKey
  const detailId = `plugin-details-${encodeURIComponent(rowKey)}`
  const descriptionId = useId()
  return (
    <li
      className={css.card}
      data-plugin-entry={entryId ?? undefined}
      data-plugin-module={moduleName}
      data-failed={failed ? 'true' : undefined}
      data-open={open ? 'true' : undefined}
    >
      <button
        className={css.cardContent}
        type="button"
        aria-expanded={open}
        aria-controls={detailId}
        aria-label={ariaLabel}
        aria-describedby={description === undefined ? undefined : descriptionId}
        onClick={() => {
          onToggle(rowKey)
        }}
      >
        <span className={css.cardMainRow}>
          <strong className={css.cardTitle} title={moduleName}>
            {title}
          </strong>
          <span className={css.cardTrailing}>
            {trailing}
            <IconChevronDownOutlineRegular className={css.chevron} size={12} aria-hidden="true" />
          </span>
        </span>
        {description === undefined ? null : (
          <span className={css.cardDescription} id={descriptionId}>
            {description}
          </span>
        )}
        {idAddsToTitle(entryId, title) ? (
          <span className={css.cardMeta}>
            <code className={css.cardIdentity} title={entryId}>
              {entrySubtitle(entryId)}
            </code>
          </span>
        ) : null}
      </button>
      {open ? (
        <div className={css.cardDetails} id={detailId}>
          {children}
        </div>
      ) : null}
    </li>
  )
}

/** Detail rows shared by every card: the Loader identity, then labeled facts. */
export function CardFacts({
  moduleName,
  moduleLabel,
  entryId,
  facts,
}: {
  readonly moduleName: string
  readonly moduleLabel: string
  readonly entryId: string | null
  readonly facts: readonly (readonly [label: string, value: ReactNode])[]
}): ReactNode {
  return (
    <>
      {entryId === null ? null : (
        <code className={css.entryValue} data-loader-entry>
          {entryId}
        </code>
      )}
      <dl className={css.details}>
        <div>
          <dt>{moduleLabel}</dt>
          <dd>{moduleName}</dd>
        </div>
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}
