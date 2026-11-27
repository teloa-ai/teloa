import { useI18n } from '../i18n/provider.tsx'
import { Switch } from '../conversation/primitives/Switch.tsx'
import css from '../SettingsShell.module.css'
import { useSettingsAction } from './use-settings-action.ts'

interface DeveloperPreference {
  id: string
  enabled: boolean
  setEnabled: (value: boolean) => Promise<void>
}

type RowProps = { preference: DeveloperPreference; description?: string | undefined }

export function DeveloperToolsSettings({ preference, description }: Partial<RowProps>) {
  return preference ? (
    <DeveloperToolsRow key={preference.id} preference={preference} description={description} />
  ) : null
}

function DeveloperToolsRow({ preference, description }: RowProps) {
  const { t } = useI18n()
  const action = useSettingsAction()
  return (
    <div className={css.developerTools}>
      <div>
        <strong>{t('settings.developerTools.title')}</strong>
        <p>{description ?? t('settings.developerTools.description')}</p>
        {action.state === 'failed' && <p role="alert">{t('error.unknown')}</p>}
      </div>
      <Switch
        checked={preference.enabled}
        disabled={action.state === 'busy'}
        label={t('settings.developerTools.title')}
        onChange={(next) => void action.run(() => preference.setEnabled(next))}
      />
    </div>
  )
}
