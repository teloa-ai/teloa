import { useLayoutEffect, useRef } from 'react'
import type { BusinessViewPage } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { measureText } from './dashboard-format.ts'
import css from './BusinessTypedViewWidget.module.css'
import board from './BusinessDashboardPage.module.css'

type Measure = NonNullable<BusinessViewPage['measures']>[number]

/** Fit the original metric typography to the card and allow a focused reading of overflowing totals. */
function MetricValue({ text }: { text: string }) {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const element = ref.current,
      parent = element?.parentElement
    if (!element || !parent) return
    let active = true,
      previousWidth = -1
    let frame: number | undefined
    const fit = () => {
      if (!active) return
      element.style.removeProperty('font-size')
      const maximum = parseFloat(getComputedStyle(element).fontSize)
      const minimum = Math.min(maximum, parseFloat(getComputedStyle(parent).fontSize))
      if (element.clientWidth > 0 && element.scrollWidth > element.clientWidth)
        element.style.fontSize =
          Math.max(minimum, (maximum * (element.clientWidth - 1)) / element.scrollWidth) + 'px'
      if (element.scrollWidth > element.clientWidth) element.tabIndex = 0
      else element.removeAttribute('tabindex')
    }
    const schedule = () => {
      if (active && frame === undefined)
        frame = requestAnimationFrame(() => {
          frame = undefined
          fit()
        })
    }
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === previousWidth) return
      previousWidth = element.clientWidth
      schedule()
    })
    observer.observe(parent)
    fit()
    void document.fonts.ready.then(schedule)
    return () => {
      active = false
      observer.disconnect()
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  }, [text])
  return (
    <strong ref={ref} title={text} className={css.clippedText}>
      {text}
    </strong>
  )
}

export function BusinessMeasure({ measure, href }: { measure: Measure; href?: string }) {
  const { t, locale, number } = useI18n()
  const value = measureText(measure.value, locale)
  return (
    <div className={css.metric} data-measure={measure.id}>
      <MetricValue text={value} />
      <span>
        {href ? (
          <a className={board.drill} href={href} aria-label={measure.label + ' · ' + value}>
            {measure.label}
          </a>
        ) : (
          measure.label
        )}
        {' · '}
        {t('business.dashboards.measure.samples', { count: number(measure.samples) })}
      </span>
    </div>
  )
}
