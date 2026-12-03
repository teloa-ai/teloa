import { environmentLabel } from '../environments/environment-label.ts'
import { useState } from 'react'
import {
  canonicalJson,
  taskEnvironmentCopy,
  taskEnvironmentCopyReceipt,
  type ConversationPlace,
  type TaskDirectoryRow,
  type TaskEnvironmentCopyReceipt,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { contentDigest } from '../content-digest.ts'
import { useI18n } from '../i18n/provider.tsx'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { directoryLink } from './directory-route.ts'

export function TaskEnvironmentCopy({
  task,
  sourceConversation,
  session,
  revision,
}: {
  task: Pick<TaskDirectoryRow, 'id'>
  sourceConversation: string
  session: string
  revision: number
}) {
  const { t } = useI18n()
  const [open, show] = useState(false)
  const [environment, setEnvironment] = useState('')
  const [directory, setDirectory] = useState('')
  const [saved, setSaved] = useState<TaskEnvironmentCopyReceipt>()
  const [missing, setMissing] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const path = '/api/work/tasks/' + task.id + '/environment-copies'
  const options = useBusinessRead<ConversationPlace>(
    open ? '/conversations/' + sourceConversation + '/context' : null,
    revision,
  )
  const candidates = options.data?.environments.filter((entry) => entry.available && entry.profile)
  const selected = candidates?.find((entry) => entry.id === environment)
  const write = useWorkbenchWrite(session, 'task-environment-copy')
  const { pending, remember, storageError } = usePendingCommand(
    'teloa:pending-task-environment-copy:' + session + ':' + task.id,
    taskEnvironmentCopy,
  )

  async function submit(check: boolean) {
    if (write.busy || pending === 'damaged') return
    const parsed = taskEnvironmentCopy.safeParse(
      pending ?? {
        requestId: crypto.randomUUID(),
        environmentId: environment,
        directory: directory.trim() || null,
      },
    )
    setInvalid(!parsed.success)
    if (!parsed.success || (!pending && !remember(parsed.data))) return
    const command = parsed.data
    const proof = contentDigest(new TextEncoder().encode(canonicalJson([task.id, command])))
    const result = await write.withRequest(
      path,
      { proof, check },
      async () => {
        if (check) {
          try {
            return await teamRequest<unknown>(path + '/' + command.requestId)
          } catch (error) {
            if (
              error instanceof TeamRequestError &&
              error.status === 404 &&
              error.message === 'environment_copy_receipt_not_found'
            )
              return null
            throw error
          }
        }
        return teamRequest<unknown>(path, 'POST', command)
      },
      command.requestId,
    )
    if (result === undefined) return
    setMissing(result === null)
    if (result === null) return
    const verified = taskEnvironmentCopyReceipt.safeParse(result)
    if (
      !verified.success ||
      verified.data.sourceTaskId !== task.id ||
      verified.data.requestId !== command.requestId ||
      verified.data.environmentId !== command.environmentId ||
      verified.data.proof !== proof
    ) {
      setInvalid(true)
      return
    }
    if (remember(null)) setSaved(verified.data)
  }

  function reset() {
    if (remember(null)) {
      setMissing(false)
      setInvalid(false)
      write.clearError()
    }
  }

  return (
    <>
      <button type="button" onClick={() => show(true)}>
        {t('task.environmentCopy.start')}
      </button>
      {open && (
        <ContextDrawer
          title={t('task.environmentCopy.start')}
          close={() => show(false)}
          padded
          canClose={!write.busy}
        >
          <p>{t('task.environmentCopy.scope')}</p>
          {saved ? (
            <a href={directoryLink('tasks', { item: saved.taskId })}>
              {t('task.environmentCopy.result')} · {saved.directory}
            </a>
          ) : pending === 'damaged' ? (
            <button type="button" onClick={reset}>
              {t('recovery.discard')}
            </button>
          ) : (
            <>
              {pending ? (
                <p>
                  {pending.directory ??
                    candidates?.find((entry) => entry.id === pending.environmentId)?.profile
                      ?.directory ??
                    t('place.environment')}
                </p>
              ) : options.data ? (
                <>
                  <label>
                    {t('place.environment')}
                    <select
                      value={environment}
                      onChange={(e) => {
                        setEnvironment(e.target.value)
                        setDirectory('')
                      }}
                    >
                      <option value="" disabled>
                        {t('place.environment')}
                      </option>
                      {candidates?.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {environmentLabel(t, entry, candidates)} · {entry.profile?.directory}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t('place.path')}
                    <input
                      disabled={!selected?.online}
                      value={directory}
                      placeholder={selected?.profile?.directory}
                      onChange={(e) => setDirectory(e.target.value)}
                    />
                  </label>
                </>
              ) : (
                <RequestStatus error={options.error} />
              )}
              {invalid && <p role="alert">{t('knowledgeReceipt.invalid')}</p>}
              {storageError && <p role="alert">{t(storageError)}</p>}
              {write.error && <p role="alert">{write.error}</p>}
              {pending ? (
                <>
                  <button type="button" disabled={write.busy} onClick={() => void submit(true)}>
                    {t('collaboration.action.recover')}
                  </button>
                  {missing && (
                    <>
                      <button
                        type="button"
                        disabled={write.busy}
                        onClick={() => void submit(false)}
                      >
                        {t('place.retryChange')}
                      </button>
                      <button type="button" disabled={write.busy} onClick={reset}>
                        {t('task.detail.reviewCurrent')}
                      </button>
                    </>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  disabled={!selected || write.busy}
                  onClick={() => void submit(false)}
                >
                  {t('task.environmentCopy.confirm')}
                </button>
              )}
            </>
          )}
        </ContextDrawer>
      )}
    </>
  )
}
