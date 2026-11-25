import { useState } from 'react'
import type { CredentialConnection } from '@teloa/protocol'
import { RequestStatus } from '../business/read.tsx'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { CollectionFooter } from '../CollectionFooter.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import css from '../AutoDreamSettingsPage.module.css'

type Credential = { id: string; name: string; version: number; revokedAt: string | null }
function Connections({ credential, close }: { credential: Credential; close: () => void }) {
  const { t, number } = useI18n()
  const { page, error, more, loadingMore } = useDirectoryPages<CredentialConnection>(
    '/api/credentials/' + encodeURIComponent(credential.id) + '/connections',
    credential.version,
    { preserveVisibleRange: true },
  )
  return (
    <ContextDrawer title={t('credentialUsage.title')} close={close} padded>
      <section className={css.card}>
        <header className={css.row}>
          <h3>{credential.name}</h3>
        </header>
        {credential.revokedAt && <p className={css.info}>{t('credentialUsage.revoked')}</p>}
        {error && <RequestStatus error={error} />}
        {!page && !error && <RequestStatus />}
        {page?.items.map((item) => (
          <div key={item.id} className={css.row}>
            <div className={css.rowText}>
              <strong>{item.name}</strong>
              <p>
                {item.team?.name ?? t('credentialUsage.shared')} ·{' '}
                {t('credentialUsage.' + item.kind)}
              </p>
            </div>
            <small className={css.status}>
              {t('credentialUsage.resources', { count: number(item.resourceCount) })}
            </small>
          </div>
        ))}
        {page && !page.total && <p className={css.info}>{t('credentialUsage.empty')}</p>}
        {page && (
          <CollectionFooter
            shown={page.items.length}
            total={page.total}
            more={!!page.next}
            busy={loadingMore}
            showMore={() => void more()}
          />
        )}
      </section>
    </ContextDrawer>
  )
}

export function CredentialConnections({ credential }: { credential: Credential }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        {t('credentialUsage.title')}
      </button>
      {open && <Connections credential={credential} close={() => setOpen(false)} />}
    </>
  )
}
