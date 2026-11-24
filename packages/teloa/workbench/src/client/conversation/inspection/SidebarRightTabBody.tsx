import { useState, type ReactNode } from 'react'
import { useI18n } from '../../i18n/provider.tsx'
import css from './SidebarRightTab.module.css'

const views = ['report', 'evidence'] as const
export type SecondaryView = (typeof views)[number]

export function SidebarRightTabBody({
  target,
  hasEvidence,
  render,
}: {
  target: string
  hasEvidence: boolean
  render: (view: SecondaryView) => ReactNode
}) {
  const { t } = useI18n()
  const [choice, choose] = useState<{ target: string; view: SecondaryView }>()
  const active = choice?.target === target && hasEvidence ? choice.view : 'report'
  const body = render(active)
  if (body == null)
    return (
      <p role="status" className={css.missing}>
        {t('sidebarRight.tab.missingTarget')}
      </p>
    )
  return (
    <div className={css.tab}>
      {hasEvidence && (
        <nav className={css.views} aria-label={t('sidebarRight.tab.views')}>
          {views.map((view) => (
            <button
              key={view}
              type="button"
              aria-current={active === view ? 'page' : undefined}
              onClick={() => choose({ target, view })}
            >
              {t(`sidebarRight.tab.view.${view}`)}
            </button>
          ))}
        </nav>
      )}
      <div className={css.body}>{body}</div>
    </div>
  )
}
