/** Save feedback and actions at the end of a provider card. */
import type { ReactNode } from 'react'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Props of {@link EditorFooter}. */
export interface EditorFooterProps {
  /** Localizer for the row's own labels. */
  t: (key: keyof typeof en) => string
  /** Whether a commit is in flight; holds Cancel and swaps the commit label. */
  busy: boolean
  /** Whether the commit is refused, as judged by the owning card. */
  submitDisabled: boolean
  /** Commit label while idle. */
  submitLabelKey: keyof typeof en
  /** Commit label while a commit is in flight. */
  submitBusyLabelKey: keyof typeof en
  /** Dismiss label; defaults to the settings editor copy. */
  cancelLabelKey?: keyof typeof en
  /** Dismiss the card without committing. */
  onCancel: () => void
  /** Run the card's commit. */
  onSubmit: () => void
  /** Notes shown before the actions: what blocks the commit or refused the last one. */
  children?: ReactNode
}

/**
 * Render the notes and the action row.
 * @param props - labels, commit state, the two actions, and the card's notes as children.
 * @returns the footer.
 */
export function EditorFooter(props: EditorFooterProps): ReactNode {
  const { t } = props
  return (
    <div className={styles.editorFooter}>
      <div className={styles['editorNotes']}>{props.children}</div>
      <div className={styles['editorActions']}>
        <button
          type="button"
          className={styles['secondaryButton']}
          disabled={props.busy}
          onClick={props.onCancel}
        >
          {t(props.cancelLabelKey ?? 'cancel')}
        </button>
        <button
          type="button"
          className={styles['primaryButton']}
          disabled={props.busy || props.submitDisabled}
          onClick={props.onSubmit}
        >
          {props.busy ? t(props.submitBusyLabelKey) : t(props.submitLabelKey)}
        </button>
      </div>
    </div>
  )
}
