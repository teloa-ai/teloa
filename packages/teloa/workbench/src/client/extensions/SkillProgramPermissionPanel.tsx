import { useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import {
  skillDirectoryLimits,
  skillProgramPermissionRequest,
  type SkillProgramDecision,
  type TeamSkillProgram,
  type TeamProgramInspection,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { TeamSkillHostStatus } from './TeamSkillHostStatus.tsx'
import { applicationInstallationLink } from '../applications/installation-link.ts'
import css from './RealSkillInstallations.module.css'

const operationLabels = {
  read: 'program.application.read',
  write: 'program.application.write',
  unlisted: 'program.application.unlisted',
} as const

/** Migrated from the original installation permission sheet. Team adoption identifies the exact program. */
export function SkillProgramPermissionPanel({
  session,
  team,
  resource,
  back,
  changed,
}: {
  session: string
  team: string
  resource: string
  back: string
  changed: () => void
}) {
  const { t, dateTime } = useI18n(),
    path =
      '/api/teams/' +
      encodeURIComponent(team) +
      '/skills/' +
      encodeURIComponent(resource) +
      '/program'
  const [revision, refresh] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [selected, setSelected] = useState<File | null>(null)
  const [reviewed, setReviewed] = useState<SkillProgramDecision | null>(null)
  const operation = useRef(false),
    fileInput = useRef<HTMLInputElement>(null)
  const { data, error: readError } = useBusinessRead<TeamSkillProgram>(path, revision)
  const { pending, remember, storageError } = usePendingCommand(
    'teloa:skill-program:' + session + ':' + team + ':' + resource,
    skillProgramPermissionRequest,
  )
  const artifact = data ? path + '/versions/' + data.versionId + '/artifacts/' + data.digest : null
  const declaration = useBusinessRead<TeamProgramInspection>(
    data?.file.state === 'verified' ? artifact + '/manifest' : null,
    revision,
  )
  function reload() {
    refresh((n) => n + 1)
    changed()
  }
  async function upload() {
    if (!selected || !artifact || operation.current) return
    if (!selected.size || selected.size > skillDirectoryLimits.totalBytes) {
      setError(t('program.sizeError'))
      return
    }
    operation.current = true
    setBusy(true)
    setError('')
    setReviewed(null)
    try {
      const response = await fetch(artifact, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/octet-stream' },
        body: selected,
      })
      if (!response.ok) {
        const problem = await response.json().catch(() => ({}))
        throw Error(
          problem.error === 'skill_program_digest_mismatch'
            ? t('program.wrongFile')
            : (problem.error ?? 'HTTP ' + response.status),
        )
      }
      setSelected(null)
      if (fileInput.current) fileInput.current.value = ''
      reload()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      operation.current = false
      setBusy(false)
    }
  }
  async function decide() {
    if (!data || operation.current || pending) return
    const command = {
      requestId: crypto.randomUUID(),
      versionId: data.versionId,
      digest: data.digest,
      previousRevision: data.permission?.revision ?? 0,
      granted: !data.permission?.granted,
    }
    if (!remember(command)) return
    operation.current = true
    setBusy(true)
    setError('')
    setReviewed(null)
    try {
      await teamRequest(path + '/permissions', 'POST', command)
      remember(null)
      reload()
    } catch (e) {
      if (
        e instanceof TeamRequestError &&
        e.status >= 400 &&
        e.status < 500 &&
        ![408, 429].includes(e.status)
      ) {
        remember(null)
        reload()
      }
      setError((e as Error).message)
    } finally {
      operation.current = false
      setBusy(false)
    }
  }
  async function review() {
    if (!pending || pending === 'damaged' || operation.current) return
    operation.current = true
    setBusy(true)
    setError('')
    try {
      const found = await teamRequest<{
        versionId: string
        digest: string
        receipt: SkillProgramDecision
      }>(path + '/permissions/' + pending.requestId)
      if (
        found.versionId !== pending.versionId ||
        found.digest !== pending.digest ||
        found.receipt.requestId !== pending.requestId ||
        found.receipt.granted !== pending.granted ||
        found.receipt.revision !== pending.previousRevision + 1
      )
        throw Error(t('error.conflict'))
      setReviewed(found.receipt)
      remember(null)
      reload()
    } catch (e) {
      setError(
        e instanceof TeamRequestError && e.status === 404
          ? t('program.noReceipt')
          : (e as Error).message,
      )
    } finally {
      operation.current = false
      setBusy(false)
    }
  }
  const applications = new Map(declaration.data?.applications?.map((app) => [app.reference, app]))
  return (
    <ContextDrawer
      title={data?.title ?? t('program.permission')}
      close={() => {
        location.hash = back
      }}
      padded
    >
      <section className={css.sheet} aria-label={t('program.permission')}>
        <h3>{t('program.permission')}</h3>
        {!data ? (
          <RequestStatus error={readError} />
        ) : (
          <>
            <p>
              {data.teamName} · {data.source}/{data.key} · {data.version}
            </p>
            <p role="status">
              {t(
                data.permission?.granted
                  ? 'program.allowed'
                  : data.permission
                    ? 'program.revoked'
                    : 'program.noPermission',
              )}
            </p>
            {data.executionHost.registration === 'registered' ? (
              <TeamSkillHostStatus team={team} />
            ) : (
              <p>{t('program.isolation')}</p>
            )}
            <p>{t('program.host.' + data.executionHost.registration)}</p>
            {data.executionHost.registration === 'registered' && (
              <dl>
                <dt>{t('program.hostReceipt')}</dt>
                <dd>
                  {data.executionHost.lastVerifiedReceiptAt ? (
                    <time dateTime={data.executionHost.lastVerifiedReceiptAt}>
                      {dateTime(data.executionHost.lastVerifiedReceiptAt)}
                    </time>
                  ) : (
                    t('program.hostNoReceipt')
                  )}
                </dd>
              </dl>
            )}
            <details open>
              <summary>{t('program.fixedVersion')}</summary>
              <dl>
                <dt>{t('program.file')}</dt>
                <dd>{data.artifact}</dd>
                <dt>SHA-256</dt>
                <dd>{data.digest}</dd>
              </dl>
              {declaration.data &&
                (declaration.data.manifest ? (
                  <ul aria-label={t('program.declaredScripts')}>
                    {declaration.data.manifest.scripts.map((script) => (
                      <li key={script.id}>
                        <code>{script.id}</code> · <code>{script.entry}</code>
                        <ul>
                          {script.applications.length ? (
                            script.applications.map((item) => {
                              const app = applications.get(item.application)
                              const declared = app?.operations.find(
                                (op) => op.key === item.operation,
                              )?.declaration
                              return (
                                <li key={item.application + '/' + item.operation}>
                                  <span>
                                    {item.application} · {item.operation}
                                  </span>
                                  {app?.installed ? (
                                    <>
                                      {' · '}
                                      <a href={applicationInstallationLink(team, app.installed)}>
                                        {app.installed.title} · v{app.installed.version}
                                      </a>
                                      {' · '}
                                      {t(operationLabels[declared ?? 'unlisted'])}
                                    </>
                                  ) : (
                                    app && <> · {t('program.application.missing')}</>
                                  )}
                                </li>
                              )
                            })
                          ) : (
                            <li>{t('program.noApplications')}</li>
                          )}
                        </ul>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{t('program.unsupportedManifest')}</p>
                ))}
              {declaration.error && <RequestStatus error={declaration.error} />}
            </details>
            <div className={css.programFiles}>
              <p role="status">
                {t(
                  data.file.state === 'verified'
                    ? 'program.fileVerified'
                    : data.file.state === 'damaged'
                      ? 'program.damaged'
                      : 'extension.skill.needsProgram',
                )}
              </p>
              {artifact && data.file.state === 'verified' && (
                <a className={css.programLink} href={artifact} download={data.artifact}>
                  {t('program.download')}
                </a>
              )}
              <input
                hidden
                type="file"
                ref={fileInput}
                aria-label={t('program.choose')}
                disabled={busy}
                onChange={(e) => {
                  setSelected(e.target.files?.[0] ?? null)
                  setError('')
                }}
              />
              {selected && <span>{selected.name}</span>}
              <div className={css.buttons}>
                <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}>
                  {t('program.choose')}
                </button>
                <button type="button" disabled={busy || !selected} onClick={() => void upload()}>
                  {t('program.save')}
                </button>
              </div>
            </div>
            <div className={css.buttons}>
              <ToolbarIconButton
                label={t('market.skill.list.refresh')}
                icon={RefreshCw}
                disabled={busy}
                onClick={() => {
                  setError('')
                  reload()
                }}
              />
              {!pending && (
                <button
                  type="button"
                  disabled={busy || (!data.permission?.granted && data.file.state !== 'verified')}
                  onClick={() => void decide()}
                >
                  {t(data.permission?.granted ? 'program.revoke' : 'program.allow')}
                </button>
              )}
              <a
                className={css.programLink}
                href={'#employees?' + new URLSearchParams({ team, resource })}
              >
                {t('program.teamSettings')}
              </a>
            </div>
          </>
        )}
        {reviewed && (
          <p role="status">
            {t('program.receiptFound')} · {t(reviewed.granted ? 'program.allow' : 'program.revoke')}{' '}
            · {reviewed.revision}
          </p>
        )}
        {pending && (
          <div className={css.buttons}>
            {pending !== 'damaged' && (
              <button type="button" disabled={busy} onClick={() => void review()}>
                {t('program.review')}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                remember(null)
                setError('')
                reload()
              }}
            >
              {t('recovery.discard')}
            </button>
          </div>
        )}
        {(error || storageError || pending === 'damaged') && (
          <p role="alert">{error || (storageError ? t(storageError) : t('recovery.nextStep'))}</p>
        )}
      </section>
    </ContextDrawer>
  )
}
