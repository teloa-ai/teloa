import type { ReactNode } from 'react'
import { type LucideIcon } from 'lucide-react'
import css from './EmptyState.module.css'

/** 空态动作：页面级最多两个，右侧那个可设为唯一实心主按钮。 */
export type EmptyAction = {
  label: string
  onClick: () => void
  primary?: boolean
  disabled?: boolean
}

/**
 * 页面级空态（1.0 设计 30）：40px 图标块 + 标题 + 一句说明 + 最多两个动作；
 * 用在整块内容为空的位置，说明要写清下一步，不写「开发中」之类研发状态。
 */
export function EmptyBlock({
  icon: Icon,
  title,
  description,
  actions,
  status = false,
}: {
  icon?: LucideIcon | undefined
  title: string
  description?: ReactNode
  actions?: readonly [] | readonly [EmptyAction] | readonly [EmptyAction, EmptyAction] | undefined
  status?: boolean
}) {
  return (
    <section className={css.block} role={status ? 'status' : undefined}>
      {Icon && (
        <span className={css.icon} aria-hidden="true">
          <Icon size={18} />
        </span>
      )}
      <h2 className={css.title}>{title}</h2>
      {description && <p className={css.description}>{description}</p>}
      {actions && actions.length > 0 && (
        <div className={css.actions}>
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              className={action.primary ? css.primary : undefined}
              disabled={action.disabled}
              onClick={action.onClick}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
