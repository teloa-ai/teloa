import { Package } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { extensionArtifactMaxBytes, type TeamExtensionDetail } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { ExtensionPermissionPanel } from './ExtensionPermissionPanel.tsx'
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
  const [file, setFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null),
    active = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      active.current?.abort()
    },
    [],
  )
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
  async function upload() {
    if (!file || active.current) return
    if (!file.size || file.size > extensionArtifactMaxBytes) {
      setError(t('program.sizeError'))
      return
    }
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError('')
    try {
      const result = await fetch(path, {
        method: 'PUT',
        credentials: 'same-origin',
        signal: controller.signal,
        headers: { 'content-type': 'application/octet-stream' },
        body: file,
      })
      if (!result.ok) {
        const detail = await result.json().catch(() => ({}))
        throw Error(
          detail.error === 'extension_artifact_digest_mismatch'
            ? t('program.wrongFile')
            : (detail.error ?? 'HTTP ' + result.status),
        )
      }
      if (controller.signal.aborted) return
      if (input.current) input.current.value = ''
      setFile(null)
      reload()
    } catch (cause) {
      if (!controller.signal.aborted) setError((cause as Error).message)
    } finally {
      if (!controller.signal.aborted) setBusy(false)
      active.current = null
    }
  }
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
        <>
          <label>
            {t('program.choose')}
            <input
              ref={input}
              type="file"
              accept=".tgz,.gz,application/gzip"
              disabled={busy}
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null)
                setError('')
              }}
            />
          </label>
          <button type="button" disabled={!file || busy} onClick={() => void upload()}>
            {t('program.save')}
          </button>
          {error && (
            <div role="alert">
              {error}{' '}
              <button type="button" disabled={busy} onClick={reload}>
                {t('market.skill.list.refresh')}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

export function RuntimeExtensionDetail({
  item,
  manage,
  session,
  reload,
}: {
  item: TeamExtensionDetail
  session: string
  manage?: string | undefined
  reload: () => void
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
        <dd>{t(extensionRuntimeLabel[item.runtime])}</dd>
      </dl>
      {manage && <a href={manage}>{t('extension.team.manage')}</a>}
      <ExtensionFile
        key={item.id + ':' + item.versionId}
        item={item}
        edit={!manage}
        reload={reload}
      />
      <ExtensionPermissionPanel
        key={session + ':' + item.team.id + ':' + item.id}
        item={item}
        session={session}
        edit={!manage}
        reload={reload}
      />
      {item.runtime === 'unverified' && (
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
