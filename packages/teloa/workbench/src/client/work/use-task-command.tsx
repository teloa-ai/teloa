import { useState } from 'react'
import type { ZodType } from 'zod'
import {
  taskCommandInputJson,
  taskCommandReceipt,
  type DeploymentSession,
  type TaskReceiptKind,
  type TaskReceiptInput,
} from '@teloa/protocol'
import { contentDigest } from '../content-digest.ts'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'

export type TaskCommandAction = 'send' | 'check' | 'resubmit'
const areas = {
  control: 'task-control',
  delivery: 'work-delivery',
  responsibility: 'task-responsibility',
} as const

export function useTaskCommand<T extends { taskId: string }>(
  session: string,
  teamId: string,
  taskId: string,
  path: string,
  kind: TaskReceiptKind,
  schema: ZodType<T>,
) {
  const write = useWorkbenchWrite(session, areas[kind])
  const { t } = useI18n()
  const [missing, setMissing] = useState<string>()
  const [lastAction, setLastAction] = useState<TaskCommandAction>()
  const key = (id: string) => [session, path, id].join('/')
  const canResubmit = (id: string) => missing === key(id)
  async function submit(input: TaskReceiptInput, action: TaskCommandAction) {
    if (action === 'resubmit' && !canResubmit(input.requestId)) return
    setMissing(undefined)
    setLastAction(action)
    const result = await write.withRequest(
      path,
      input,
      async () => {
        let saved: unknown
        const invalid = t('artifact.panel.text.014')
        if (action === 'check') {
          const owner = await teamRequest<DeploymentSession>('/api/session')
          if (owner.status !== 'signed-in' || owner.sessionId !== session) throw Error(invalid)
          const proof = contentDigest(
            new TextEncoder().encode(
              taskCommandInputJson(kind, { kind: 'owner', id: owner.userId }, taskId, input),
            ),
          )
          const response = taskCommandReceipt.safeParse(
            await teamRequest(path + '/requests/' + input.requestId + '?proof=' + proof),
          )
          if (!response.success) throw Error(invalid)
          const receipt = response.data
          if (
            receipt.kind !== kind ||
            receipt.teamId !== teamId ||
            receipt.taskId !== taskId ||
            receipt.requestId !== input.requestId ||
            receipt.proof !== proof
          )
            throw Error(invalid)
          if (receipt.state === 'missing') return null
          saved = receipt.result
        } else saved = await teamRequest(path, 'POST', input)
        const parsed = schema.safeParse(saved)
        if (!parsed.success || parsed.data.taskId !== taskId) throw Error(invalid)
        return parsed.data
      },
      input.requestId,
    )
    if (result === null) setMissing(key(input.requestId))
    return result
  }
  const rejected =
    lastAction !== 'check' &&
    write.status !== undefined &&
    write.status >= 400 &&
    write.status < 500 &&
    ![408, 429].includes(write.status) &&
    !['assignee_request_changed', 'work_control_changed', 'delivery_request_changed'].includes(
      write.error,
    )
  return {
    submit,
    canResubmit,
    rejected,
    busy: write.busy,
    status: write.status,
    error: write.error,
    clearError: write.clearError,
  }
}

export function ResubmitTaskCommand({ busy, submit }: { busy: boolean; submit: () => void }) {
  const { t } = useI18n()
  return (
    <>
      <p role="status">{t('recovery.noReceipt')}</p>
      <button type="button" disabled={busy} onClick={submit}>
        {t('recovery.resubmit')}
      </button>
    </>
  )
}
