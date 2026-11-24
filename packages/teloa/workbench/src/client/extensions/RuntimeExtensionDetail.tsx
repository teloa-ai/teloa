import { Package } from 'lucide-react'
import type { TeamExtensionDetail } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import css from './TeamCapabilitiesPage.module.css'
import list from './RealSkillInstallations.module.css'

export function RuntimeExtensionDetail({
  item,
  manage,
}: {
  item: TeamExtensionDetail
  manage?: string | undefined
}) {
  const { t } = useI18n()
  return (
    <div className={list.detail}>
      <div className={css.extensionIdentity}>
        <Package size={24} aria-hidden />
        <div>
          <h2>{item.version.title}</h2>
          <small>
            {item.artifact.name} · {item.artifact.version}
          </small>
        </div>
      </div>
      <p>{item.description}</p>
      <dl>
        <dt>{t('material.team')}</dt>
        <dd>{item.team.name}</dd>
        <dt>{t('extension.field.installation')}</dt>
        <dd>
          {item.preparedFrom.source}/{item.preparedFrom.key} · {item.preparedFrom.version}
        </dd>
        <dt>{t('extension.team.target')}</dt>
        <dd>
          {t('extension.team.' + item.environment.status)}
          {item.environment.id && (
            <>
              {' '}
              · <code>{item.environment.id}</code>
            </>
          )}
        </dd>
        <dt>{t('extension.field.runtime')}</dt>
        <dd>{t('extension.unverified')}</dd>
      </dl>
      {manage && <a href={manage}>{t('extension.team.manage')}</a>}
      <p className={css.registeredNotice}>{t('extension.team.requireObservation')}</p>
      <details className={css.technical}>
        <summary>{t('extension.team.versions')}</summary>
        <p>
          {item.version.source}/{item.version.key} · {item.version.version}
          <br />
          <code>{item.version.digest}</code>
        </p>
        <p>
          {item.artifact.name} · {item.artifact.version}
          <br />
          <code>{item.artifact.digest}</code>
        </p>
      </details>
      <details className={css.technical}>
        <summary>
          {t('extension.team.usedBy')} · {item.usedBy.length}
        </summary>
        <ul className={css.extensionComponents}>
          {item.usedBy.map((use) => (
            <li key={use.id}>
              <strong>{use.title}</strong>
              <small>
                {use.resource.source}/{use.resource.key} · {use.resource.version}
              </small>
              <span>
                {t(
                  use.required
                    ? 'market.industry.contents.requiredYes'
                    : 'market.skillSecrets.optional',
                )}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  )
}
