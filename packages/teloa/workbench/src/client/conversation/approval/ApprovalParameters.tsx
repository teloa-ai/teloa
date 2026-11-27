import { useMemo, useState } from 'react'
import type { BackgroundRecord } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import css from './ApprovalPanel.module.css'

export function ApprovalParameters({
  record,
  preview = false,
}: {
  record: Pick<BackgroundRecord, 'parameters' | 'digest'>
  preview?: boolean
}) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  // History can contain many large requests. Format the selected one when it is opened.
  const text = useMemo(
    () => (preview || expanded ? JSON.stringify(record.parameters, null, 2) : undefined),
    [record.parameters, preview, expanded],
  )
  const abbreviated = text !== undefined && text.length > 4096
  return (
    <>
      {preview && abbreviated && (
        <p>
          {t('approvalPrompt.preview')}
          <br />
          {text.slice(0, 512)}…
        </p>
      )}
      <details
        {...(preview && { open: !abbreviated })}
        onToggle={(event) => setExpanded(event.currentTarget.open)}
      >
        <summary>{t('approvalPrompt.fullParameters')}</summary>
        {text !== undefined && (
          <pre className={preview ? undefined : css.historyParameters}>{text}</pre>
        )}
      </details>
      <small>{'SHA-256 ' + record.digest}</small>
    </>
  )
}
