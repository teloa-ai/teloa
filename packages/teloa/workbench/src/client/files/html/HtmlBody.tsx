import { useMemo } from 'react'
import { useI18n } from '../../i18n/provider.tsx'
import { createBasicHtmlDocument } from './basic-document.ts'
import css from './HtmlBody.module.css'

/** Render a complete working file in the original static document viewer. */
export function HtmlBody({ data }: { data: Uint8Array<ArrayBuffer> }) {
  const { t } = useI18n()
  const html = useMemo(() => {
    try {
      return createBasicHtmlDocument(data)
    } catch {
      return undefined
    }
  }, [data])
  if (html === undefined)
    return (
      <p className={css.status} role="alert">
        {t('workingHtml.failed')}
      </p>
    )
  return (
    <iframe
      className={css.frame}
      srcDoc={html}
      sandbox=""
      title={t('workingHtml.frame')}
      data-html-preview
    />
  )
}
