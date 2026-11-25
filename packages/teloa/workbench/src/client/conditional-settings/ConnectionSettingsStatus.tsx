import { TriangleAlert } from 'lucide-react'
import { useI18n } from '../i18n/provider.tsx'
import { optionalConnectionSections, type OptionalConnectionSection } from '../settings-route.ts'
import page from '../AutoDreamSettingsPage.module.css'
import channel from './ImChannelsSettingsPage.module.css'
import { WebRecognitionSettings } from './WebRecognitionSettings.tsx'

export function ConnectionSettingsStatus({ section }: { section: OptionalConnectionSection }) {
  const { t } = useI18n()
  const { title, status } = optionalConnectionSections[section]
  if (section === 'teloa-im-channels')
    return (
      <section className={channel.section} aria-label={t(title)}>
        <h2 className={channel.pageTitle}>{t(title)}</h2>
        <p className={channel.notice} role="status">
          {t(status)}
        </p>
      </section>
    )
  return (
    <section className={page.page} aria-label={t(title)}>
      <h2>{t(title)}</h2>
      {section === 'teloa-voice-service' && <WebRecognitionSettings />}
      {section === 'teloa-hardware-devices' ? (
        <div className={page.missing} role="status">
          <TriangleAlert size={14} aria-hidden="true" />
          <span>{t(status)}</span>
        </div>
      ) : (
        <p role="status">{t(status)}</p>
      )}
    </section>
  )
}
