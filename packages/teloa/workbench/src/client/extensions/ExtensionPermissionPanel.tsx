import { useRef, useState } from 'react'
import {
  extensionPermissionRequest,
  type ExtensionPermission,
  type ExtensionPermissionRequest,
  type TeamExtensionDetail,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import css from './RealSkillInstallations.module.css'

type Level = ExtensionPermissionRequest['level']
const levels: Level[] = ['none', 'prepare', 'run']
type Reply = { receipt: ExtensionPermission | null; current: ExtensionPermission | null }

function matches(receipt: ExtensionPermission, command: ExtensionPermissionRequest) {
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

export function ExtensionPermissionPanel({
  item,
  session,
  edit,
  reload,
}: {
  item: TeamExtensionDetail
  session: string
  edit: boolean
  reload: () => void
}) {
  const { t } = useI18n()
  const level = item.permission?.level ?? 'none',
    revision = item.permission?.revision ?? 0
  const { nodeId, id: environmentId } = item.environment
  const scope = [item.versionId, item.artifact.digest, environmentId, nodeId, revision].join(':')
  const path = '/api/teams/' + item.team.id + '/extensions/' + item.id + '/permissions'
  const { pending, remember, storageError } = usePendingCommand(
    'teloa:extension-permission:' + session + ':' + item.team.id + ':' + item.id,
    extensionPermissionRequest,
  )
  const [choice, select] = useState<{ scope: string; level: Level }>()
  const [missing, setMissing] = useState(''),
    [error, setError] = useState(''),
    [reviewed, setReviewed] = useState<ExtensionPermission>()
  const chosen = choice?.scope === scope ? choice.level : level
  const operation = useRef(false),
    [busy, setBusy] = useState(false)
  function create(): ExtensionPermissionRequest | undefined {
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
      const result =
        mode === 'check'
          ? await teamRequest<Reply>(path + '/' + command.requestId)
          : await teamRequest<Reply>(path, 'POST', command)
      if (mode === 'check' && !result.receipt) {
        setMissing(command.requestId)
        setError(t('program.noReceipt'))
        return
      }
      if (!result.receipt || !matches(result.receipt, command)) throw Error(t('error.conflict'))
      setReviewed(result.receipt)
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
    <section className={css.programFiles} aria-label={t('extension.permission.title')}>
      <h3>{t('extension.permission.title')}</h3>
      <p role="status">{t('extension.permission.' + level)}</p>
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
                  {t('extension.permission.' + v)}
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
              SHA-256 · <code>{original?.digest ?? item.artifact.digest}</code>
              {pending && pending !== 'damaged' && (
                <> · {t('extension.permission.' + pending.level)}</>
              )}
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
                {t('extension.permission.save')}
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
              {t('program.receiptFound')} · {t('extension.permission.' + reviewed.level)} ·{' '}
              {reviewed.revision}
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
