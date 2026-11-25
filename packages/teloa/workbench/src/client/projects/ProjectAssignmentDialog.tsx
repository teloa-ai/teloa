import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { openDialog } from '../dialog-focus.ts'
import { useDialogDismiss } from '../use-dialog-dismiss.ts'
import { useI18n } from '../i18n/provider.tsx'
import css from '../work/TaskPage.module.css'

/** The task editor opens on the goal and returns focus to its original entry. */
export function ProjectAssignmentDialog({
  title,
  busy,
  close,
  submit,
  children,
}: {
  title: string
  busy: boolean
  close: () => void
  submit: (form: HTMLFormElement) => void
  children: ReactNode
}) {
  const { t } = useI18n(),
    dialog = useRef<HTMLDialogElement>(null)
  const dismiss = useDialogDismiss(close, !busy)
  useEffect(() => openDialog(dialog.current, dialog.current?.querySelector('[data-task-goal]')), [])
  return (
    <dialog
      ref={dialog}
      className={css.dialog + ' ' + css.alignedDialog}
      aria-label={title}
      {...dismiss}
    >
      <form
        className={css.form}
        aria-busy={busy}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          submit(e.currentTarget)
        }}
      >
        <header>
          <h2>{title}</h2>
          <button type="button" aria-label={t('task.form.close')} disabled={busy} onClick={close}>
            <X size={16} />
          </button>
        </header>
        {children}
      </form>
    </dialog>
  )
}
