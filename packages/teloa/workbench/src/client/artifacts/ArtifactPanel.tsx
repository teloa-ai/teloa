import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { BusinessEvidence } from '@teloa/protocol'
import { openDialog } from '../dialog-focus.ts'
import { useDialogDismiss } from '../use-dialog-dismiss.ts'
import { useI18n } from '../i18n/provider.tsx'
import { ArtifactPanelHeader } from './ArtifactPanelHeader.tsx'
import { ArtifactAssetDownload, ArtifactAssetPreview } from './ArtifactAssetPreview.tsx'
import base from '../work/TaskPage.module.css'
import css from './ArtifactPanel.module.css'

export function ArtifactPanel({
  count,
  close,
  children,
}: {
  count: number
  close: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { t } = useI18n()
  const dismiss = useDialogDismiss(close)
  useEffect(() => openDialog(dialog.current), [])
  return (
    <dialog
      ref={dialog}
      className={[base.dialog, css.panel].join(' ')}
      aria-label={t('artifact.panel.text.006')}
      {...dismiss}
    >
      <ArtifactPanelHeader count={count}>
        <button
          type="button"
          data-artifact-close
          aria-label={t('artifact.panel.text.009')}
          onClick={close}
        >
          <X size={16} />
        </button>
      </ArtifactPanelHeader>
      <div className={css.layout}>
        <article className={css.content} aria-label={t('artifact.panel.text.021')}>
          {children}
        </article>
      </div>
    </dialog>
  )
}

export function EvidencePreviewButton({
  file,
  employee,
  revision = 0,
}: {
  file: BusinessEvidence
  employee: string | null
  revision?: number
}) {
  const [open, setOpen] = useState(false)
  const { t } = useI18n()
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={t('artifact.panel.text.048') + ' · ' + file.title}
        onClick={() => setOpen(true)}
      >
        {t('artifact.panel.text.048')}
      </button>
      {open && (
        <ArtifactPanel count={1} close={() => setOpen(false)}>
          <h3>{file.title}</h3>
          <p>SHA-256 {file.digest}</p>
          <ArtifactAssetDownload file={file} employee={employee} />
          <ArtifactAssetPreview key={revision} file={file} employee={employee} />
        </ArtifactPanel>
      )}
    </>
  )
}
