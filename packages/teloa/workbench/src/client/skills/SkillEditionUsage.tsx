import { useState } from 'react'
import { skillEditionUsagePage } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useInstallationChanges } from '../extensions/use-installation-changes.ts'
import { useI18n } from '../i18n/provider.tsx'
import type { DirectoryOwner } from '../work/directory-data.ts'
import css from '../extensions/RealSkillInstallations.module.css'

export function SkillEditionUsage({ edition, owner }: { edition: string; owner: DirectoryOwner }) {
  const { t } = useI18n()
  const { revision, refresh } = useInstallationChanges(owner)
  const [pages, setPages] = useState<string[]>([])
  const after = pages.at(-1)
  const { data, error } = useBusinessRead(
    '/api/skill-library/' +
      encodeURIComponent(edition) +
      '/uses' +
      (after ? '?after=' + encodeURIComponent(after) : ''),
    revision,
    true,
    skillEditionUsagePage,
  )
  const page = data?.edition === edition && data.after === (after ?? null) ? data : undefined
  const next = page?.next
  const title = t('market.skill.usage.title')
  return (
    <section className={css.sheet} aria-label={title}>
      <h3>{title}</h3>
      {page && <p>{t('market.skill.usage.count', { count: page.total })}</p>}
      {!page ? (
        <RequestStatus error={data ? 'invalid_business_response' : error} retry={refresh} />
      ) : page.items.length ? (
        <ul>
          {page.items.map((row) => (
            <li key={row.id}>
              <strong>
                <a
                  href={'#employees?' + new URLSearchParams({ team: row.teamId, resource: row.id })}
                >
                  {row.teamName}
                </a>
              </strong>
              <small>{t('market.skill.usage.record', { id: row.id })}</small>
            </li>
          ))}
        </ul>
      ) : (
        !after && <p>{t('market.skill.usage.none')}</p>
      )}
      {(after || next) && (
        <div className={css.buttons}>
          {after && (
            <button type="button" onClick={() => setPages(pages.slice(0, -1))}>
              {t('workspaceSearch.previous')}
            </button>
          )}
          {next && (
            <button type="button" onClick={() => setPages([...pages, next])}>
              {t('workspaceSearch.next')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
