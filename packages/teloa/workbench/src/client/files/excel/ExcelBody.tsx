/** Read-only spreadsheet surface backed by browser-parsed workbook data. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Workbook } from '@fortune-sheet/react'
import { Button } from '../../conversation/primitives/Button.tsx'
import { IconWarningTriangleOutlineRegular } from '../../conversation/primitives/icons/index.tsx'
import { Tooltip } from '../../conversation/primitives/Tooltip.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { workingFilePreviewBytes } from '../file-reader.ts'
import fortuneCss from '@fortune-sheet/react/dist/index.css?inline'
import type { ExcelFormat } from './format.ts'
import type { ExcelPreview, ExcelLimits } from './model.ts'
import { parseExcel } from './parse.ts'
import css from './ExcelBody.module.css'

const limits: ExcelLimits = {
  maxBytes: workingFilePreviewBytes,
  maxCells: 250_000,
  timeoutMs: 15_000,
}
type State = { data: Uint8Array<ArrayBuffer>; format: ExcelFormat } & (
  { value: ExcelPreview } | { error: string }
)
const scopedStyles = `@scope ([data-excel-preview]) { ${fortuneCss} }`

/**
 * Display stored spreadsheet values and formats without editing or recalculation.
 * Keep the mounted workbook sized to its preview pane.
 * @param props - Complete workbook bytes, limits, and locale.
 * @returns An isolated spreadsheet surface with cancellable loading.
 */
export function ExcelBody({
  data,
  format,
}: {
  data: Uint8Array<ArrayBuffer>
  format: ExcelFormat
}): ReactNode {
  const { t, locale, list } = useI18n()
  const language =
    locale === 'zh-CN' ? 'zh' : locale.startsWith('zh-') ? 'zh-TW' : locale === 'es' ? 'es' : 'en'
  const [state, setState] = useState<State>()
  const [attempt, setAttempt] = useState(0)
  const workbookRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    setState(undefined)
    void parseExcel(data, format, limits, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setState({ data, format, value })
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setState({ data, format, error: error instanceof Error ? error.message : 'invalid' })
      },
    )
    return () => {
      controller.abort()
    }
  }, [data, format, attempt])
  useLayoutEffect(() => {
    const root = workbookRef.current
    if (!root) return
    // FortuneSheet initializes its internal edit state after mounting its formula bar.
    // Keep preview fields selectable for copying from the first paint, including after a sheet switch.
    const lockEditors = () => {
      for (const input of root.querySelectorAll<HTMLElement>(
        '[contenteditable]:not([contenteditable="false"])',
      ))
        input.contentEditable = 'false'
    }
    lockEditors()
    const observer = new MutationObserver(lockEditors)
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['contenteditable'],
    })
    return () => observer.disconnect()
  }, [state])
  useEffect(() => {
    const element = workbookRef.current
    if (element === null || typeof ResizeObserver === 'undefined') return
    // FortuneSheet measures its canvas on window resize, but pane resizing does not emit that event.
    const observer = new ResizeObserver(() => {
      window.dispatchEvent(new Event('resize'))
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [state])
  if (state?.data !== data || state.format !== format)
    return (
      <p className={css.status} role="status">
        {t('workingExcel.loading')}
      </p>
    )
  if ('error' in state)
    return (
      <div className={css.status} role="alert">
        <span>
          {t(
            `workingExcel.${state.error === 'tooLarge' || state.error === 'timeout' || state.error === 'encoding' ? state.error : 'invalid'}`,
          )}
        </span>
        <Button
          size="sm"
          onClick={() => {
            setAttempt((value) => value + 1)
          }}
        >
          {t('common.retry')}
        </Button>
      </div>
    )
  const hasFormulas = state.value.sheets.some((sheet) =>
    sheet.celldata?.some((cell) => cell.v?.f !== undefined),
  )
  return (
    <section className={css.body} data-excel-preview aria-label={t('workingExcel.title')}>
      <style>{scopedStyles}</style>
      {state.value.unsupportedFeatures.length > 0 && (
        <div className={css.notice} role="note" data-excel-unsupported-notice>
          <IconWarningTriangleOutlineRegular size={16} />
          <span>
            {t('workingExcel.unsupportedNotice', {
              features: list(
                state.value.unsupportedFeatures.map((feature) => t(`workingExcel.${feature}`)),
              ),
            })}
          </span>
        </div>
      )}
      <div
        ref={workbookRef}
        className={`${css.workbook} ${hasFormulas ? css.withFormulaWarning : ''}`}
        onDoubleClickCapture={(event) => {
          // This sheet-tab gesture enters rename mode even when Workbook receives allowEdit=false.
          if (
            event.target instanceof Element &&
            event.target.closest('.luckysheet-sheets-item-name')
          ) {
            event.preventDefault()
            event.stopPropagation()
          }
        }}
      >
        {hasFormulas && (
          <Tooltip portal label={t('workingExcel.formulaWarning')} side="bottom" delayMs={500}>
            <button
              type="button"
              className={css.formulaWarning}
              aria-label={t('workingExcel.formulaWarning')}
              data-excel-formula-warning
            >
              <IconWarningTriangleOutlineRegular size={14} />
            </button>
          </Tooltip>
        )}
        <Workbook
          key={`${attempt}:${language}`}
          data={state.value.sheets}
          lang={language}
          allowEdit={false}
          showToolbar={false}
          showFormulaBar
          showSheetTabs
          forceCalculation={false}
          cellContextMenu={['copy']}
          headerContextMenu={[]}
          sheetTabContextMenu={[]}
          filterContextMenu={[]}
        />
      </div>
    </section>
  )
}
