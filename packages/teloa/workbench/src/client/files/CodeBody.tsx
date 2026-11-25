import { CodeBlock } from '../conversation/primitives/markdown/CodeBlock.tsx'
import { useI18n } from '../i18n/provider.tsx'
import css from './CodeBody.module.css'

/** The pinned document renderer receives checked Node text instead of a DSH file address. */
export function CodeBody({
  text,
  language,
  complete,
  wrap,
}: {
  text: string
  language: string
  complete: boolean
  wrap: boolean
}) {
  const { t } = useI18n()
  return (
    <div className={css.renderer} data-code-preview data-wrap={wrap}>
      <CodeBlock
        className={css.code}
        code={text}
        copyText={text}
        lang={language}
        streaming={!complete}
        wrap={wrap}
        lineNumbers
        copyLabel={t('collaboration.markdown.code.copyLabel')}
        copiedLabel={t('collaboration.markdown.code.copiedLabel')}
        toolbarLabels={{
          codeLabel: t('workingFile.code'),
          wrapLabel: t('workingFile.wrap'),
          unwrapLabel: t('workingFile.unwrap'),
        }}
      />
    </div>
  )
}
