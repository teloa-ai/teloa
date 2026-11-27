import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import {
  canonicalJson,
  projectCommandReceipt,
  projectDefinition,
  savedProject,
  type ProjectDetail,
} from '@teloa/protocol'
import { contentDigest } from '../content-digest.ts'
import { useI18n } from '../i18n/provider.tsx'
import { usePendingCommand } from '../use-pending-command.ts'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { projectFields } from './editor-draft.ts'

const command = z.strictObject({
  projectId: z.uuid(),
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  fields: projectDefinition,
})
type Command = z.infer<typeof command>

/** A check only reads the receipt; repeating a missing write retains its original version and member selection. */
export function useProjectRosterChange(
  project: ProjectDetail,
  scope: string,
  refresh: () => void,
  saved: () => void,
) {
  const { t } = useI18n()
  const book = usePendingCommand('teloa:project-members:' + scope + ':' + project.id, command)
  const pending =
    book.pending && book.pending !== 'damaged' && book.pending.projectId === project.id
      ? book.pending
      : null
  const damaged = !!book.pending && !pending
  const [busy, setBusy] = useState(false),
    [missing, setMissing] = useState(false),
    [error, setError] = useState('')
  const [outdatedRevision, setOutdatedRevision] = useState<number>()
  const live = useRef(true),
    lock = useRef(false)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  async function perform(input: Command, write: boolean) {
    if (lock.current || input.projectId !== project.id) return
    lock.current = true
    setBusy(true)
    setError('')
    setMissing(false)
    const change = { kind: 'settings', fields: input.fields }
    const revision = input.expectedRevision + 1
    const digest = contentDigest(
      new TextEncoder().encode(
        canonicalJson({ id: project.id, expectedRevision: input.expectedRevision, change }),
      ),
    )
    let checking = !write
    try {
      if (write) {
        const receipt = savedProject.parse(
          await teamRequest('/api/projects/' + project.id + '/changes', 'POST', {
            requestId: input.requestId,
            expectedRevision: input.expectedRevision,
            change,
          }),
        )
        if (receipt.id !== project.id || receipt.revision !== revision)
          throw Error('project_receipt_mismatch')
        checking = true
      }
      const receipt = projectCommandReceipt.parse(
        await teamRequest('/api/projects/requests/' + input.requestId),
      )
      if (
        receipt.id !== project.id ||
        receipt.requestId !== input.requestId ||
        receipt.revision !== revision ||
        receipt.digest !== digest
      )
        throw Error('project_receipt_mismatch')
      if (live.current && book.remember(null)) {
        saved()
        refresh()
      }
    } catch (e) {
      if (!live.current) return
      if (checking && e instanceof TeamRequestError && e.status === 404) setMissing(true)
      else if (
        !checking &&
        e instanceof TeamRequestError &&
        [400, 401, 403, 404, 409, 422].includes(e.status) &&
        e.message !== 'project_request_changed'
      ) {
        book.remember(null)
        setError(e.status === 409 ? t('project.roster.changed') : t('business.records.readError'))
        if (e.status === 409) {
          setOutdatedRevision(input.expectedRevision)
          refresh()
        }
      } else setError(t('business.records.unknown'))
    } finally {
      lock.current = false
      if (live.current) setBusy(false)
    }
  }
  function change(employeeIds: string[], leaderId: string | null) {
    if (book.pending || lock.current || outdatedRevision === project.revision) return
    const fields = projectDefinition.safeParse({
      ...projectFields(project),
      employeeIds: [...employeeIds].sort(),
      leaderId,
    })
    if (!fields.success) {
      setError(t('error.invalidInput'))
      return
    }
    const input = {
      projectId: project.id,
      requestId: crypto.randomUUID(),
      expectedRevision: project.revision,
      fields: fields.data,
    }
    if (book.remember(input)) void perform(input, true)
  }
  return {
    busy,
    pending: !!book.pending,
    outdated: outdatedRevision === project.revision,
    error: damaged
      ? t('error.browserRecoveryStorage')
      : book.storageError
        ? t(book.storageError)
        : error,
    change,
    check: pending ? () => void perform(pending, false) : undefined,
    retry: pending && missing ? () => void perform(pending, true) : undefined,
    discard:
      pending && missing
        ? () => {
            if (book.remember(null)) {
              setMissing(false)
              setError('')
            }
          }
        : undefined,
  }
}
