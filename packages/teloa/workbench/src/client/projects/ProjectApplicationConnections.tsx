import { useState } from 'react'
import { projectApplicationConnection, type ProjectApplicationConnections } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'

type Input = ReturnType<typeof projectApplicationConnection.parse>

export function ProjectApplicationConnectionSettings({
  project,
  scope,
  revision,
  archived,
  refresh,
}: {
  project: string
  scope: string
  revision: number
  archived: boolean
  refresh: () => void
}) {
  const { locale, t } = useI18n(),
    zh = locale.startsWith('zh')
  const [open, show] = useState(false),
    [draft, edit] = useState<Omit<Input, 'requestId'> | null>(null)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const storage = usePendingCommand(
    'teloa:project-connection:' + scope + ':' + project,
    projectApplicationConnection,
  )
  const path = `/api/projects/${project}/application-connections`
  const read = useBusinessRead<ProjectApplicationConnections>(open ? path : null, revision, true)
  const current = read.data?.projectId === project ? read.data : undefined
  async function save(recover: boolean) {
    if (
      busy ||
      storage.pending === 'damaged' ||
      (recover
        ? !storage.pending
        : !draft || archived || !current || draft.expectedRevision !== current.revision)
    )
      return
    const input = storage.pending ?? { ...draft!, requestId: crypto.randomUUID() }
    if (!recover && !storage.remember(input)) return
    setBusy(true)
    setError('')
    try {
      const receipt = recover
        ? await teamRequest<{ id: string; revision: number }>(
            `/api/projects/requests/${input.requestId}`,
          )
        : await teamRequest<{ id: string; revision: number }>(path, 'PUT', input)
      if (receipt.id !== project || receipt.revision !== input.expectedRevision + 1)
        throw Error('project_receipt_mismatch')
      storage.remember(null)
      edit(null)
      refresh()
    } catch (reason) {
      if (
        reason instanceof TeamRequestError &&
        (recover ? reason.status === 404 : reason.status < 500)
      ) {
        storage.remember(null)
        refresh()
      }
      setError(t('error.conflict'))
    } finally {
      setBusy(false)
    }
  }
  const useDefault = zh ? '沿用团队默认' : 'Use the team default'
  return (
    <details open={open} onToggle={(e) => show(e.currentTarget.open)}>
      <summary>{zh ? '各团队的默认应用连接' : 'Default application connections by team'}</summary>
      {open && !current && <RequestStatus error={read.error} />}
      {current?.teams.map(({ team, options, configured }) => {
        const apps = new Map(
          [...options, ...configured].map((entry) => [entry.applicationId, entry.title]),
        )
        if (!apps.size) return null
        return (
          <fieldset key={team.id} disabled={archived || busy || !!storage.pending}>
            <legend>{team.name}</legend>
            {[...apps].map(([applicationId, title]) => {
              const saved = configured.find((item) => item.applicationId === applicationId)
              const value =
                draft?.teamId === team.id && draft.applicationId === applicationId
                  ? draft.connectionId
                  : saved?.connectionId
              const choices = options.filter((entry) => entry.applicationId === applicationId)
              return (
                <label key={applicationId}>
                  {title}
                  <select
                    value={value ?? ''}
                    onChange={(e) =>
                      edit({
                        teamId: team.id,
                        applicationId,
                        connectionId: e.currentTarget.value || null,
                        expectedRevision: current.revision,
                      })
                    }
                  >
                    <option value="">{useDefault}</option>
                    {saved &&
                      !choices.some((choice) => choice.connectionId === saved.connectionId) && (
                        <option value={saved.connectionId} disabled>
                          {saved.name}
                        </option>
                      )}
                    {choices.map((choice) => (
                      <option key={choice.connectionId} value={choice.connectionId}>
                        {choice.name}
                      </option>
                    ))}
                  </select>
                </label>
              )
            })}
          </fieldset>
        )
      })}
      {draft && !storage.pending && (
        <button
          type="button"
          disabled={busy || archived || !current || draft.expectedRevision !== current.revision}
          onClick={() => void save(false)}
        >
          {zh ? '保存团队默认连接' : 'Save team default connection'}
        </button>
      )}
      {storage.pending && storage.pending !== 'damaged' && (
        <button type="button" disabled={busy} onClick={() => void save(true)}>
          {zh ? '查找原保存结果' : 'Check the original save'}
        </button>
      )}
      {(error || storage.storageError || storage.pending === 'damaged') && (
        <p role="alert">{error || t(storage.storageError || 'error.conflict')}</p>
      )}
    </details>
  )
}
