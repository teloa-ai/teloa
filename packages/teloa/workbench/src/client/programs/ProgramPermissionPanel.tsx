import { useRef, useState } from 'react'
import {
  environmentProgramPermissionRequest,
  applicationProgramPermissionRequest,
  programPermissionReply,
  programPermissionLookupReply,
  type EnvironmentProgramPermission,
  type EnvironmentProgramPermissionRequest,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import css from '../extensions/RealSkillInstallations.module.css'

type Level = EnvironmentProgramPermissionRequest['level']
type ProgramPermissionTarget = {
  id: string
  team: { id: string; name: string }
  versionId: string
  artifact: { name: string; version: string; digest: string }
  environment: { id: string | null; nodeId: string | null }
  file: { state: 'verified' | 'damaged' | 'required' }
  permission: EnvironmentProgramPermission | null
}
function matches(
  receipt: EnvironmentProgramPermission,
  command: EnvironmentProgramPermissionRequest,
) {
  return (
    receipt.requestId === command.requestId &&
    receipt.versionId === command.versionId &&
    receipt.environmentId === command.environmentId &&
    receipt.nodeId === command.nodeId &&
    receipt.digest === command.digest &&
    receipt.revision === command.previousRevision + 1 &&
    receipt.level === command.level
  )
}

export function ProgramPermissionPanel({
  kind,
  item,
  session,
  edit,
  reload,
}: {
  kind: 'extension' | 'application'
  item: ProgramPermissionTarget
  session: string
  edit: boolean
  reload: () => void
}) {
  const { t } = useI18n()
  const isExtension = kind === 'extension'
  const title = t(isExtension ? 'extension.permission.title' : 'program.permission')
  const levels: Level[] = isExtension ? ['none', 'prepare', 'run'] : ['none', 'run']
  function status(value: Level) {
    if (isExtension) return t('extension.permission.' + value)
    return t(
      value === 'run'
        ? 'market.catalog.connector.programGranted'
        : 'market.catalog.connector.programRequired',
    )
  }
  function option(value: Level) {
    if (isExtension) return t('extension.permission.' + value)
    return t(value === 'run' ? 'program.allow' : 'program.revoke')
  }
  const level = item.permission?.level ?? 'none',
    revision = item.permission?.revision ?? 0
  const { nodeId, id: environmentId } = item.environment
  const scope = [item.versionId, item.artifact.digest, environmentId, nodeId, revision].join(':')
  const path =
    '/api/teams/' +
    item.team.id +
    '/' +
    (isExtension ? 'extensions' : 'applications') +
    '/' +
    item.id +
    '/permissions'
  const { pending, remember, storageError } =
    usePendingCommand<EnvironmentProgramPermissionRequest>(
      'teloa:' + kind + '-permission:' + session + ':' + item.team.id + ':' + item.id,
      isExtension ? environmentProgramPermissionRequest : applicationProgramPermissionRequest,
    )
  const [choice, select] = useState<{ scope: string; level: Level }>()
  const [missing, setMissing] = useState(''),
    [error, setError] = useState(''),
    [reviewed, setReviewed] = useState<EnvironmentProgramPermission>()
  const chosen = choice?.scope === scope ? choice.level : level
  const operation = useRef(false),
    [busy, setBusy] = useState(false)
  function create(): EnvironmentProgramPermissionRequest | undefined {
    if (!environmentId || !nodeId || chosen === level) return
    return {
      requestId: crypto.randomUUID(),
      versionId: item.versionId,
      digest: item.artifact.digest,
      environmentId,
      nodeId,
      previousRevision: revision,
      level: chosen,
    }
  }
  async function handle(mode: 'save' | 'check' | 'retry') {
    if (!edit || operation.current || pending === 'damaged') return
    const command = mode === 'save' ? !pending && create() : pending
    if (!command || (mode === 'retry' && missing !== command.requestId)) return
    if (mode === 'save' && !remember(command)) return
    operation.current = true
    setBusy(true)
    setError('')
    setMissing('')
    setReviewed(undefined)
    try {
      let saved: EnvironmentProgramPermission | null
      if (mode === 'check') {
        const result = programPermissionLookupReply.safeParse(
          await teamRequest(path + '/' + command.requestId),
        )
        if (
          !result.success ||
          result.data.teamId !== item.team.id ||
          result.data.resourceId !== item.id ||
          result.data.requestId !== command.requestId
        )
          throw Error(t('error.conflict'))
        saved = result.data.receipt
      } else {
        const result = programPermissionReply.safeParse(await teamRequest(path, 'POST', command))
        if (!result.success) throw Error(t('error.conflict'))
        saved = result.data.receipt
      }
      if (mode === 'check' && saved === null) {
        setMissing(command.requestId)
        setError(t('program.noReceipt'))
        return
      }
      if (!saved || !matches(saved, command)) throw Error(t('error.conflict'))
      setReviewed(saved)
      remember(null)
      select(undefined)
      reload()
    } catch (cause) {
      if (
        mode !== 'check' &&
        cause instanceof TeamRequestError &&
        [403, 404, 409, 422].includes(cause.status)
      ) {
        remember(null)
        select(undefined)
        reload()
      }
      setError(
        cause instanceof TeamRequestError && cause.status === 409
          ? t('error.conflict')
          : (cause as Error).message,
      )
    } finally {
      operation.current = false
      setBusy(false)
    }
  }
  const original = pending && pending !== 'damaged' ? pending : undefined
  return (
    <section className={css.programFiles} aria-label={title}>
      <h3>{title}</h3>
      <p role="status">{status(level)}</p>
      {!isExtension && !nodeId && <p>{t('extension.team.unpaired')}</p>}
      {edit && (
        <>
          <label>
            {t('extension.permission.choose')}
            <select
              value={chosen}
              disabled={busy || !!pending}
              onChange={(e) => select({ scope, level: e.currentTarget.value as Level })}
            >
              {levels.map((v) => (
                <option
                  key={v}
                  value={v}
                  disabled={v !== 'none' && (!nodeId || item.file.state !== 'verified')}
                >
                  {option(v)}
                </option>
              ))}
            </select>
          </label>
          {(chosen !== level || (pending && pending !== 'damaged')) && (
            <p>
              {item.team.name} ·{' '}
              {original && original.versionId !== item.versionId
                ? original.versionId
                : item.artifact.name + ' · ' + item.artifact.version}
              <br />
              {t('extension.team.target')} · <code>{original?.environmentId ?? environmentId}</code>
              <br />
              Node · <code>{original?.nodeId ?? nodeId}</code>
              <br />
              {!isExtension && <>{t('business.industry.resourceVersion')} · </>}SHA-256 ·{' '}
              <code>{original?.digest ?? item.artifact.digest}</code>
              {pending && pending !== 'damaged' && <> · {option(pending.level)}</>}
            </p>
          )}
          <div className={css.buttons}>
            {!pending ? (
              <button
                type="button"
                disabled={
                  busy ||
                  chosen === level ||
                  !environmentId ||
                  !nodeId ||
                  (chosen !== 'none' && item.file.state !== 'verified')
                }
                onClick={() => void handle('save')}
              >
                {t(
                  isExtension
                    ? 'extension.permission.save'
                    : 'market.catalog.connector.confirmProgramPermission',
                )}
              </button>
            ) : (
              <>
                {pending !== 'damaged' && (
                  <button type="button" disabled={busy} onClick={() => void handle('check')}>
                    {t('program.review')}
                  </button>
                )}
                {pending !== 'damaged' && missing === pending.requestId && (
                  <button type="button" disabled={busy} onClick={() => void handle('retry')}>
                    {t('common.retry')}
                  </button>
                )}
                {(pending === 'damaged' || missing === pending.requestId) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      remember(null)
                      setMissing('')
                      setError('')
                      reload()
                    }}
                  >
                    {t('recovery.discard')}
                  </button>
                )}
              </>
            )}
          </div>
          {reviewed && (
            <p role="status">
              {t('program.receiptFound')} · {status(reviewed.level)} · {reviewed.revision}
            </p>
          )}
          {(error || storageError || pending === 'damaged') && (
            <p role="alert">{error || t(storageError || 'recovery.nextStep')}</p>
          )}
        </>
      )}
    </section>
  )
}
