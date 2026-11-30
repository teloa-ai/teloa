import type { EmployeeApplicationGrant, TeamProgramInspection } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'

export interface ScriptApplicationAccess {
  grants: readonly EmployeeApplicationGrant[] | undefined
  accounts: readonly { id: string; name: string; active: boolean }[]
  select: (application: string) => void
}

export function ScriptApplicationGrants({
  program,
  access,
}: {
  program: TeamProgramInspection
  access: ScriptApplicationAccess
}) {
  const { t } = useI18n()
  if (!program.applications?.length) return null
  const scripts = new Map<string, string[]>()
  for (const script of program.manifest?.scripts ?? []) {
    for (const { application, operation } of script.applications) {
      const key = application + ':' + operation
      const declaringScripts = scripts.get(key) ?? []
      declaringScripts.push(script.id)
      scripts.set(key, declaringScripts)
    }
  }
  return (
    <details>
      <summary>{t('program.employeeApplicationGrants')}</summary>
      {program.applications.map(({ reference, installed, operations }) => (
        <section key={reference} aria-label={reference}>
          <h5>{installed ? installed.title + ' · v' + installed.version : reference}</h5>
          {!installed && <p>{t('program.application.missing')}</p>}
          <ul>
            {operations.map(({ key, declaration }) => {
              const grants =
                installed &&
                access.grants?.filter(
                  (g) => !g.revokedAt && g.applicationId === installed.id && g.tool === key,
                )
              return (
                <li key={key}>
                  <code>{reference + ' · ' + key}</code>
                  {' · '}
                  {scripts.get(reference + ':' + key)?.join(', ')}
                  {installed && <p>{t(`program.application.${declaration ?? 'unlisted'}`)}</p>}
                  {grants &&
                    (grants.length ? (
                      <ul>
                        {grants.map((g) => {
                          const account = access.accounts.find((row) => row.id === g.accountId)
                          return (
                            <li key={g.id}>
                              {t('program.grantAccount', { account: account?.name ?? g.accountId })}
                              {account &&
                                !account.active &&
                                ' · ' + t('capabilityCenter.skill.disabled')}
                            </li>
                          )
                        })}
                      </ul>
                    ) : (
                      <p>{t('program.noEmployeeGrant')}</p>
                    ))}
                </li>
              )
            })}
          </ul>
          {installed && (
            <button type="button" onClick={() => access.select(installed.id)}>
              {t('program.chooseGrantApplication', { application: installed.title })}
            </button>
          )}
        </section>
      ))}
    </details>
  )
}
