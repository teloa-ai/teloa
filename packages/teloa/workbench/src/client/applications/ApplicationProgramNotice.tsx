import type { ManagedApplicationProgram, TeamPreviewResource } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import css from './ApplicationProgramNotice.module.css'

export function ApplicationProgramNotice({
  program,
  tools,
}: {
  program: ManagedApplicationProgram
  tools?: TeamPreviewResource['tools']
}) {
  const { t } = useI18n()
  const operations = tools?.flatMap(({ cli, ...tool }) => (cli ? [{ ...tool, ...cli }] : [])) ?? []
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
      {operations.length > 0 && (
        <>
          <h4>{t('market.application.operations')}</h4>
          <ul>
            {operations.map((operation) => (
              <li key={operation.key}>
                <strong>{operation.title}</strong> ·{' '}
                {t('market.application.effect.' + operation.action)}
                <details>
                  <summary>{t('market.application.contract')}</summary>
                  <p>
                    <code>{[operation.key, ...operation.args].join(' · ')}</code>
                  </p>
                  <ul>
                    {operation.parameters.map((p) => (
                      <li key={p.name}>
                        {p.title} · {p.type} ·{' '}
                        {t(p.required ? 'market.trust.required' : 'market.trust.optional')} ·{' '}
                        <code>{p.flag}</code>
                        {p.enum && <> · {p.enum.map(String).join(' / ')}</>}
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
        </>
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
