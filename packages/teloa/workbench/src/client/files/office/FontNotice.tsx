import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../../conversation/primitives/Button.tsx'
import { Tooltip } from '../../conversation/primitives/Tooltip.tsx'
import {
  IconCloseOutlineRegular,
  IconWarningTriangleOutlineRegular,
} from '../../conversation/primitives/icons/index.tsx'
import { useAnchoredPosition } from '../../conversation/primitives/useAnchoredPosition.ts'
import { useDismissOnOutsidePointer } from '../../conversation/primitives/useDismissOnOutsidePointer.ts'
import { useI18n } from '../../i18n/provider.tsx'
import css from './FontNotice.module.css'

export function FontNotice({ fonts }: { fonts: readonly string[] }): ReactNode {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const open = fonts.length > 0 && expanded
  const anchor = useRef<HTMLSpanElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  const position = useAnchoredPosition({
    open,
    anchorRef: anchor,
    panelRef: panel,
    gap: 8,
    margin: 12,
  })
  useDismissOnOutsidePointer(
    anchor,
    open,
    () => {
      setExpanded(false)
    },
    panel,
  )
  const closeDetails = (): void => {
    setExpanded(false)
    anchor.current?.querySelector('button')?.focus()
  }
  const positioned = position !== null
  useLayoutEffect(() => {
    if (!open || !positioned) return
    panel.current?.focus()
  }, [open, positioned])
  if (fonts.length === 0) return null
  const label = t('workingOffice.viewMissingFonts', { count: fonts.length })
  return (
    <>
      <Tooltip label={label} side="bottom" delayMs={500} disabled={open}>
        <span ref={anchor} className={css.anchor} data-office-font-warning>
          <button
            type="button"
            className={css.warning}
            aria-label={label}
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            aria-haspopup="dialog"
            onClick={() => {
              setExpanded((value) => !value)
            }}
          >
            <IconWarningTriangleOutlineRegular />
          </button>
        </span>
      </Tooltip>
      {open &&
        createPortal(
          <div
            ref={panel}
            id={id}
            role="dialog"
            aria-labelledby={`${id}-title`}
            aria-describedby={`${id}-description`}
            tabIndex={-1}
            className={css.panel}
            style={{ ...position, visibility: position === null ? 'hidden' : undefined }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                closeDetails()
              }
            }}
            onBlur={(event) => {
              if (
                event.relatedTarget instanceof Node &&
                !event.currentTarget.contains(event.relatedTarget) &&
                !anchor.current?.contains(event.relatedTarget)
              )
                setExpanded(false)
            }}
          >
            <div className={css.panelHeader}>
              <h3 id={`${id}-title`}>{t('workingOffice.missingFontsTitle')}</h3>
              <Button
                size="sm"
                aria-label={t('workingOffice.closeDetails')}
                onClick={closeDetails}
                icon={<IconCloseOutlineRegular />}
              />
            </div>
            <p id={`${id}-description`} className={css.description}>
              {t('workingOffice.missingFontsDescription')}
            </p>
            <p className={css.count}>
              {t('workingOffice.missingFontsCount', { count: fonts.length })}
            </p>
            <ul className={css.fonts}>
              {fonts.map((font) => (
                <li key={font}>{font}</li>
              ))}
            </ul>
          </div>,
          anchor.current?.closest('dialog[open], [data-guest-workbench]') ?? document.body,
        )}
    </>
  )
}
