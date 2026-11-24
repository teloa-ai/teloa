import { useState } from 'react'
import type { TeamPreview } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import css from '../MarketPage.module.css'

/** The selected file or catalog entry fixes the candidate. Existing team versions come from preparation receipts. */
export function IndustryUpdatePreview({ preview }: { preview: TeamPreview }) {
  const { t } = useI18n()
  const [id, setId] = useState('')
  const selected = preview.previous.find((team) => team.id === id) ?? preview.previous[0]
  if (!selected) return null
  return (
    <section className={css.sheet} aria-label={t('market.preparation.versions')}>
      <h3>{t('market.preparation.versions')}</h3>
      <label>
        {t('market.preparation.existing')}
        <select value={selected.id} onChange={(event) => setId(event.target.value)}>
          {preview.previous.map((team) => (
            <option key={team.id} value={team.id}>
              {team.name} · {team.version}
            </option>
          ))}
        </select>
      </label>
      <div className={css.component}>
        <a
          href={'#employees?' + new URLSearchParams({ team: selected.id })}
          target="_blank"
          rel="noopener noreferrer"
        >
          {selected.name} · {selected.version}
        </a>
        <span>
          <code>{t('market.industry.updatePreview.baselineHash', { hash: selected.digest })}</code>
        </span>
      </div>
      <div className={css.component}>
        <strong>
          {preview.title} · {preview.version}
        </strong>
        <span>
          <code>{t('market.industry.updatePreview.candidateHash', { hash: preview.digest })}</code>
        </span>
      </div>
    </section>
  )
}
