import { environmentLabel, readableMachineName } from './environment-label.ts'
import { useCallback, useEffect, useState } from 'react'
import { Monitor } from 'lucide-react'
import type { PersonalNodeRegistration } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { PersonalPairing } from './PersonalPairing.tsx'
import { ProjectFolderSettings } from './ProjectFolderSettings.tsx'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { observeWorkbench } from '../feeds/shared-events.ts'
import css from './WorkspaceSettings.module.css'

export function DeviceLocations({ owner }: { owner: DirectoryOwner }) {
  const { t } = useI18n()
  const [revision, setRevision] = useState(0)
  const [pairing, setPairing] = useState(false)
  const [unpair, setUnpair] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { data, error: loadError } = useBusinessRead<{ nodes: PersonalNodeRegistration[] }>(
    '/api/nodes',
    revision,
    true,
  )
  const personal = data?.nodes.filter((node) => node.teamId === null)
  const refresh = useCallback(() => setRevision((value) => value + 1), [])
  useEffect(() => {
    const feed = observeWorkbench(owner, {
      snapshot: refresh,
      refresh,
      clear: refresh,
      notice(n) {
        if (
          n.type === 'reset' ||
          (n.type === 'change' && n.change.kind === 'nodeAvailabilityChanged')
        )
          refresh()
      },
    })
    feed.watch([])
    return () => feed.close()
  }, [owner, refresh])
  async function revoke(id: string) {
    setBusy(true)
    setError('')
    try {
      await teamRequest('/api/nodes/' + encodeURIComponent(id), 'DELETE')
      setUnpair(null)
      refresh()
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className={css.page}>
      <h2>{t('workspaceSettings.title')}</h2>
      <div className={css.deviceActions}>
        <button type="button" className={css.primaryAction} onClick={() => setPairing(true)}>
          {t('nodePair.add')}
        </button>
        <button type="button" onClick={refresh}>
          {t('place.refreshDevices')}
        </button>
      </div>
      {pairing && <PersonalPairing close={() => setPairing(false)} onPaired={refresh} />}
      {error && <p role="alert">{error}</p>}
      {!personal ? (
        <RequestStatus error={loadError} />
      ) : personal.length === 0 ? (
        <p>{t('place.noTarget')}</p>
      ) : (
        <ul className={css.list}>
          {personal.map((node) => {
            const profile = node.profile
            const label = environmentLabel(t, node, personal)
            const machine = readableMachineName(node.machine)
            return (
              <li key={node.nodeId} className={css.row}>
                <div className={css.summary}>
                  <Monitor aria-hidden="true" size={20} />
                  <div>
                    <strong>{label}</strong>
                    {machine && machine !== label && <small>{machine}</small>}
                    {profile && (
                      <>
                        <small>{profile.account}</small>
                        <code>{profile.directory}</code>
                      </>
                    )}
                    <small>
                      {t(
                        node.revokedAt
                          ? 'place.revoked'
                          : node.online
                            ? 'nodePair.online'
                            : 'place.offline',
                      )}
                    </small>
                    {profile && profile.kind !== 'container' && (
                      <p>
                        {t(profile.platformHost ? 'place.host' : 'place.machine', {
                          account: profile.account,
                        })}
                      </p>
                    )}
                  </div>
                </div>
                {!node.revokedAt && unpair !== node.nodeId && (
                  <div className={css.actions}>
                    <button type="button" onClick={() => setUnpair(node.nodeId)}>
                      {t('nodePair.revoke')}
                    </button>
                  </div>
                )}
                {unpair === node.nodeId && (
                  <div className={css.editor}>
                    <p>{t('nodePair.revokeConfirm')}</p>
                    <div className={css.actions}>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void revoke(node.nodeId)}
                      >
                        {t('nodePair.revoke')}
                      </button>
                      <button type="button" disabled={busy} onClick={() => setUnpair(null)}>
                        {t('workspaceSettings.cancel')}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {data && <ProjectFolderSettings owner={owner} environments={data.nodes} />}
    </section>
  )
}
