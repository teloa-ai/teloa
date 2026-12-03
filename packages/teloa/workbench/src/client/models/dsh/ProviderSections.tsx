import { useId, type ReactNode } from 'react'
import type { ModelsKey } from './locales.ts'
import { IconChevronDownOutlineRegular, IconChevronRightOutlineRegular } from './primitives.tsx'
import styles from './ModelsSection.module.css'

export function CustomSettings({
  title,
  open,
  onToggle,
  children,
}: {
  title: string
  open: boolean
  onToggle: (next: boolean) => void
  children: ReactNode
}) {
  const body = useId()
  return (
    <section className={styles.fold} aria-label={title}>
      <button
        type="button"
        className={styles.foldToggle}
        aria-expanded={open}
        aria-controls={body}
        onClick={() => onToggle(!open)}
      >
        {open ? (
          <IconChevronDownOutlineRegular size={14} />
        ) : (
          <IconChevronRightOutlineRegular size={14} />
        )}
        {title}
      </button>
      <div id={body} className={styles.foldBody} hidden={!open}>
        {children}
      </div>
    </section>
  )
}

export function ModelCatalogSection({
  t,
  overridden,
  onReset,
  disabled,
  actions,
  children,
}: {
  t: (key: ModelsKey) => string
  overridden?: boolean | undefined
  onReset?: (() => void) | undefined
  disabled: boolean
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section className={styles.modelCatalog} aria-label={t('models')}>
      <div className={styles.modelListHead}>
        <div className={styles.modelCatalogHeading}>
          <span className={styles.modelCatalogTitle}>{t('models')}</span>
          {overridden !== undefined && (
            <span className={styles.modelCatalogMeta}>
              {t(overridden ? 'modelsCustomized' : 'modelsInherited')}
            </span>
          )}
        </div>
        {overridden && onReset && (
          <button type="button" className={styles.textAction} disabled={disabled} onClick={onReset}>
            {t('resetModels')}
          </button>
        )}
        {actions}
      </div>
      {children}
    </section>
  )
}
