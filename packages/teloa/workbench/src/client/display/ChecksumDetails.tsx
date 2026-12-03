import { useI18n } from '../i18n/provider.tsx'
import css from './ChecksumDetails.module.css'

export function ChecksumDetails({ digest }: { digest: string }) {
  const { t } = useI18n()
  return (
    <details className={css.details}>
      <summary>{t('material.checksumDetails')}</summary>
      <code>SHA-256 · {digest}</code>
    </details>
  )
}
