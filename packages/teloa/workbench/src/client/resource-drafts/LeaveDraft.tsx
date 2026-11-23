import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { openDialog } from '../dialog-focus.ts'
import { useDialogDismiss } from '../use-dialog-dismiss.ts'
import { useI18n } from '../i18n/provider.tsx'
import base from '../AccountDialog.module.css'
import css from './BusinessBuilderPanel.module.css'

export function LeaveDraft() {
  const { t } = useI18n(),
    heading = useId(),
    description = useId()
  const [target, choose] = useState<HTMLElement | null>(null)
  const dialog = useRef<HTMLDialogElement>(null),
    stay = useRef<HTMLButtonElement>(null)
  const allowed = useRef<HTMLElement | null>(null)
  useEffect(() => {
    function intercept(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      )
        return
      const entry =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>('a[href^="#"], [data-workbench-navigation] button')
          : null
      if (
        !entry ||
        entry === allowed.current ||
        entry.closest('dialog') ||
        entry.getAttribute('aria-current') === 'page'
      )
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      choose(entry)
    }
    document.addEventListener('click', intercept, true)
    return () => document.removeEventListener('click', intercept, true)
  }, [])
  useEffect(() => {
    if (target) return openDialog(dialog.current, stay.current)
  }, [target])
  const dismiss = useDialogDismiss(() => choose(null))
  if (!target) return null
  return createPortal(
    <dialog
      ref={dialog}
      className={[base.dialog, css.leaveDialog, css.panel].join(' ')}
      aria-labelledby={heading}
      aria-describedby={description}
      {...dismiss}
    >
      <h3 id={heading}>{t('business.plan.leaveTitle')}</h3>
      <p id={description}>{t('resourceDraft.unsaved')}</p>
      <div className={css.leaveActions}>
        <button
          type="button"
          onClick={() => {
            const entry = target
            choose(null)
            allowed.current = entry
            try {
              entry.click()
            } finally {
              allowed.current = null
            }
          }}
        >
          {t('business.plan.keepLeave')}
        </button>
        <button ref={stay} type="button" className={css.primary} onClick={() => choose(null)}>
          {t('business.plan.continue')}
        </button>
      </div>
    </dialog>,
    document.body,
  )
}
