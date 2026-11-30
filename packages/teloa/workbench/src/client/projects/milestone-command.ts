import { useEffect, useRef, useState } from 'react'
import {
  canonicalJson,
  milestoneDeliveryReceipt,
  projectCommandReceipt,
  type MilestoneDeliveryReceipt,
} from '@teloa/protocol'
import { contentDigest } from '../content-digest.ts'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'

export function useMilestoneCommand<T extends { requestId: string }>({
  key,
  schema,
  path,
  operation,
  matches,
  onSaved,
  refresh,
}: {
  key: string
  schema: { parse(value: unknown): T }
  path: string
  operation: (input: Omit<T, 'requestId'>) => object
  matches: (saved: MilestoneDeliveryReceipt, input: T) => boolean
  onSaved: (saved: MilestoneDeliveryReceipt) => void
  refresh: () => void
}) {
  const { t } = useI18n()
  const book = usePendingCommand(key, schema)
  const pending = book.pending && book.pending !== 'damaged' ? book.pending : null
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [missing, setMissing] = useState(false)
  const lock = useRef(false),
    live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  async function perform(action: 'check' | 'send', input?: T) {
    if (lock.current || book.pending === 'damaged') return
    if (action === 'check' ? !pending : pending ? !missing || input !== undefined : !input) return
    const command = pending ?? input
    if (!command || (!pending && !book.remember(command))) return
    lock.current = true
    setBusy(true)
    setError('')
    setMissing(false)
    try {
      let saved
      if (action === 'check') {
        const { requestId, ...fields } = command
        const receipt = projectCommandReceipt.parse(
          await teamRequest('/api/projects/requests/' + requestId),
        )
        const digest = contentDigest(new TextEncoder().encode(canonicalJson(operation(fields))))
        if (receipt.requestId !== requestId || receipt.digest !== digest)
          throw Error(t('error.conflict'))
        saved = milestoneDeliveryReceipt.parse({
          id: receipt.id,
          revision: receipt.revision,
          deliveryId: receipt.deliveryId,
          version: receipt.version,
        })
      } else {
        saved = milestoneDeliveryReceipt.parse(await teamRequest(path, 'POST', command))
      }
      if (!matches(saved, command)) throw Error(t('error.conflict'))
      if (live.current) {
        book.remember(null)
        onSaved(saved)
        refresh()
      }
    } catch (cause) {
      if (!live.current) return
      if (action === 'check' && cause instanceof TeamRequestError && cause.status === 404) {
        setMissing(true)
        setError(t('project.task.receiptMissing'))
      } else if (
        action === 'send' &&
        cause instanceof TeamRequestError &&
        [400, 403, 404, 409, 413, 422].includes(cause.status) &&
        cause.message !== 'project_request_changed'
      ) {
        book.remember(null)
        setError(cause.status === 409 ? t('error.conflict') : cause.message)
        refresh()
      } else setError(action === 'check' ? (cause as Error).message : t('business.records.unknown'))
    } finally {
      lock.current = false
      if (live.current) setBusy(false)
    }
  }

  return {
    book,
    pending,
    busy,
    error,
    missing,
    check: () => perform('check'),
    send: (input?: T) => perform('send', input),
  }
}
