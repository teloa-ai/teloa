import { useRef, useState } from 'react'
import { teamRequest } from '../teams-client.ts'
import { Package } from 'lucide-react'
import { ResourceFileUpload } from '../files/ResourceFileUpload.tsx'
import { extensionArtifactMaxBytes, type TeamExtensionDetail } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { ProgramPermissionPanel } from '../programs/ProgramPermissionPanel.tsx'
import css from './TeamCapabilitiesPage.module.css'
import list from './RealSkillInstallations.module.css'

export const extensionRuntimeLabel: Record<TeamExtensionDetail['runtime'], string> = {
  absent: 'market.presentation.status.notInstalled',
  stopped: 'extension.inactive',
  running: 'extension.running',
  partial: 'extension.partial',
  failed: 'extension.failed',
  transitioning: 'extension.loading',
  unverified: 'extension.unverified',
}

function ExtensionFile({
  item,
  edit,
  reload,
}: {
  item: TeamExtensionDetail
  edit: boolean
  reload: () => void
}) {
  const { t } = useI18n()
  const path =
    '/api/teams/' +
    item.team.id +
    '/extensions/' +
    item.id +
    '/versions/' +
    item.versionId +
    '/artifacts/' +
    item.artifact.digest
  const name = item.artifact.name + '-' + item.artifact.version + '.tgz'
  return (
    <section className={list.programFiles} aria-label={t('program.file')}>
      <p role="status">
        {t(
          item.file.state === 'verified'
            ? 'program.fileVerified'
            : item.file.state === 'damaged'
              ? 'program.damaged'
              : 'extension.file.required',
        )}
      </p>
      {item.file.state === 'verified' && (
        <a className={list.programLink} href={path} download={name}>
          {t('program.download')}
        </a>
      )}
      {edit && (
        <ResourceFileUpload
          key={path}
          path={path}
          accept=".tgz,.gz,application/gzip"
          label={t('program.choose')}
          limit={extensionArtifactMaxBytes}
          sizeMessage={t('program.sizeError')}
          explain={(code) =>
            code === 'extension_artifact_digest_mismatch' ? t('program.wrongFile') : code
          }
          reload={reload}
        />
      )}
    </section>
  )
}

export function RuntimeExtensionDetail({
  item,
  current,
  manage,
  session,
  reload,
}: {
  item: TeamExtensionDetail
  session: string
  current: boolean
  manage?: string | undefined
  reload: () => void
}) {
  const { t } = useI18n()
  const [saving, setSaving] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const pending = useRef(false)
  const base =
    '/api/teams/' +
    item.team.id +
    '/extensions/' +
    item.id +
    '/versions/' +
    item.versionId +
    '/permissions/'
  async function changeSelection() {
    if (pending.current || !current || !item.control || !item.enablement || manage) return
    pending.current = true
    setSaving(true)
    setUncertain(false)
    try {
      await teamRequest(base + item.control.permissionId + '/selection', 'POST', {
        selected: !item.enablement.selected,
        revision: item.control.revision,
      })
    } catch {
      setUncertain(true)
    } finally {
      pending.current = false
      setSaving(false)
      reload()
    }
  }
  const runtime = current && !saving ? item.runtime : 'unverified'
  const choice = current && !saving ? item.enablement : null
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
        {choice && (
          <>
            <dt>{t('extension.field.enabled')}</dt>
            <dd>
              {t(
                choice.restartRequired
                  ? choice.selected
                    ? 'bundledExtensions.state.enablePending'
                    : 'bundledExtensions.state.disablePending'
                  : choice.selected
                    ? 'extension.enabled'
                    : 'extension.disabled',
              )}
            </dd>
          </>
        )}
        <dt>{t('extension.field.runtime')}</dt>
        <dd>{t(extensionRuntimeLabel[runtime])}</dd>
      </dl>
      {current &&
        !saving &&
        item.entry?.versionId === item.versionId &&
        item.enablement?.selected &&
        item.runtime === 'running' && (
          <a className={list.programLink} href={base + item.entry.permissionId + '/use'}>
            {t('extension.use.open')}
          </a>
        )}
      {!manage && choice && item.control && (
        <button type="button" onClick={changeSelection}>
          {t(choice.selected ? 'bundledExtensions.disable' : 'bundledExtensions.enable')}
        </button>
      )}
      {uncertain && <p role="alert">{t('extension.selection.recheck')}</p>}
      {manage && <a href={manage}>{t('extension.team.manage')}</a>}
      <ExtensionFile
        key={item.id + ':' + item.versionId}
        item={item}
        edit={!manage}
        reload={reload}
      />
      <ProgramPermissionPanel
        kind="extension"
        key={session + ':' + item.team.id + ':' + item.id}
        item={item}
        session={session}
        edit={!manage}
        reload={reload}
      />
      {runtime === 'unverified' && (
        <p className={css.registeredNotice}>{t('extension.team.requireObservation')}</p>
      )}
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
