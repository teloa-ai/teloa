import type { BusinessEvidence } from '@teloa/protocol'
import { evidenceDownloadPath } from '../artifacts/ArtifactAssetPreview.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { ChecksumDetails } from '../display/ChecksumDetails.tsx'

export function ReportEvidenceLink({ file }: { file: BusinessEvidence }) {
  const { t } = useI18n()
  return (
    <>
      <a download href={evidenceDownloadPath({ file, employee: null })}>
        {file.title || t('delivery.evidence')}
      </a>
      <ChecksumDetails digest={file.digest} />
    </>
  )
}
