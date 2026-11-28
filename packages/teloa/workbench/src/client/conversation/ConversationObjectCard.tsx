import { ChevronRight, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import css from './ConversationObjectCard.module.css'

export function ConversationObjectCard({
  id,
  label,
  title,
  subtitle,
  state,
  open,
  children,
}: {
  id: string
  label: string
  title: string
  subtitle: string
  state: string
  open: () => void
  children?: ReactNode
}) {
  return (
    <section className={css.card} aria-label={label} data-object-id={id}>
      <button type="button" className={css.row} onClick={open}>
        <span className={css.icon}>
          <Sparkles size={16} aria-hidden />
        </span>
        <span className={css.text}>
          <strong>{title}</strong>
          <small>{subtitle}</small>
        </span>
        <span className={css.state}>{state}</span>
        <ChevronRight size={14} aria-hidden />
      </button>
      {children}
    </section>
  )
}
