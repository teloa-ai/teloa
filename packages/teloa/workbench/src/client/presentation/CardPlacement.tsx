import type { DashboardCardLayout } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import css from '../resource-drafts/BusinessSetupManualEditor.module.css'

export function CardPlacement({
  layout,
  index,
  change,
}: {
  layout: DashboardCardLayout | undefined
  index: number
  change: (next: DashboardCardLayout | undefined) => void
}) {
  const { t } = useI18n()
  return (
    <>
      <label className={css.check}>
        <input
          type="checkbox"
          checked={!!layout}
          onChange={(e) =>
            change(
              e.target.checked
                ? { x: (index % 3) * 4, y: Math.floor(index / 3), w: 4, h: 1 }
                : undefined,
            )
          }
        />
        {t('presentation.placeCard')}
      </label>
      {layout && (
        <div className={css.actions}>
          {(['x', 'y', 'w', 'h'] as const).map((axis) => {
            const origin = axis === 'x' || axis === 'y' ? 1 : 0
            return (
              <label key={axis}>
                {t('business.manual.layout.' + axis)}
                <input
                  type="number"
                  required
                  min={1}
                  max={axis === 'y' ? undefined : 12}
                  value={layout[axis] + origin}
                  onChange={(e) => {
                    const value = e.target.valueAsNumber
                    if (Number.isSafeInteger(value)) change({ ...layout, [axis]: value - origin })
                  }}
                />
              </label>
            )
          })}
        </div>
      )}
    </>
  )
}
