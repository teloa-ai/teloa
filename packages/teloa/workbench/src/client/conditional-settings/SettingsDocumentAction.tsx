import { FileCode2 } from 'lucide-react'
import { useI18n } from '../i18n/provider.tsx'
import css from '../SettingsShell.module.css'
import { useSettingsAction } from './use-settings-action.ts'

interface LocalSettingsDocument {
  id: string
  open: () => Promise<void>
}

export function SettingsDocumentAction({
  loopback,
  document,
}: {
  loopback: boolean
  document?: LocalSettingsDocument
}) {
  return loopback && document ? (
    <OpenSettingsDocument key={document.id} open={document.open} />
  ) : null
}

function OpenSettingsDocument({ open }: Pick<LocalSettingsDocument, 'open'>) {
  const { t } = useI18n()
  const action = useSettingsAction()
  const busy = action.state === 'busy'
  return (
    <div className={css.documentAction}>
      {action.state === 'failed' && <span role="alert">{t('settings.document.unavailable')}</span>}
      <button type="button" disabled={busy} onClick={() => void action.run(open)}>
        <FileCode2 size={16} aria-hidden />
        <span>{t(busy ? 'settings.document.opening' : 'settings.document.open')}</span>
      </button>
    </div>
  )
}
