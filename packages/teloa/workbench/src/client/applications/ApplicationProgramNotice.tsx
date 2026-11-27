import type { ManagedApplicationProgram } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import css from './ApplicationProgramNotice.module.css'

export function ApplicationProgramNotice({ program }: { program: ManagedApplicationProgram }) {
  const { t } = useI18n()
  return (
    <section className={css.notice} aria-label={t('market.catalog.connector.programTitle')}>
      <h3>{t('market.catalog.connector.programTitle')}</h3>
      <p>
        {program.package} · {program.version}
      </p>
      <p>{t('market.catalog.connector.programEntry', { entry: program.bin })}</p>
      <p>{t('market.catalog.connector.programBoundary')}</p>
      {!!program.args.length && (
        <details>
          <summary>{t('market.catalog.connector.programArguments')}</summary>
          <ul>
            {program.args.map((arg, i) => (
              <li key={i}>
                <code>{arg}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
      <details>
        <summary>{t('market.catalog.connector.programChecksums')}</summary>
        <p>
          {program.package} · <code>{program.integrity}</code>
        </p>
        <p>
          {program.dependencyLock.path} · SHA-256 <code>{program.dependencyLock.sha256}</code>
        </p>
      </details>
    </section>
  )
}
