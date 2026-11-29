import { useState } from 'react'
import { z } from 'zod'
import {
  canonicalJson,
  projectCommandReceipt,
  projectMaterialChange,
  savedProject,
  type ProjectMaterialChange,
  type ProjectDetail,
} from '@teloa/protocol'
import { contentDigest } from '../content-digest.ts'
import { useI18n } from '../i18n/provider.tsx'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'

const stored = projectMaterialChange.extend({
  projectId: z.uuid(),
  labels: z.array(z.string()).min(1).max(100),
})
type Stored = z.infer<typeof stored>

export function useProjectMaterialChange(project: ProjectDetail, scope: string, saved: () => void) {
  const projectId = project.id
  const { t } = useI18n()
  const book = usePendingCommand('teloa:project-materials:' + scope + ':' + projectId, stored)
  const write = useWorkbenchWrite(scope, 'project')
  const path = '/api/projects/' + projectId + '/materials'
  const pending =
    book.pending && book.pending !== 'damaged' && book.pending.projectId === projectId
      ? book.pending
      : null
  const [missing, setMissing] = useState<string>()
  async function perform(input: Stored, submit: boolean) {
    const { expectedRevision, requestId, change } = input
    const body = { expectedRevision, requestId, change }
    setMissing(undefined)
    const result = await write.withRequest(
      path,
      body,
      async () => {
        const revisionMatches = (revision: number) =>
          revision === expectedRevision + 1 ||
          (change.kind === 'search' && revision === expectedRevision)
        let written: number | undefined
        if (submit) {
          const result = savedProject.parse(await teamRequest(path, 'POST', body))
          if (result.id !== projectId || !revisionMatches(result.revision))
            throw Error(t('business.records.unknown'))
          written = result.revision
        }
        try {
          const receipt = projectCommandReceipt.parse(
            await teamRequest('/api/projects/requests/' + requestId),
          )
          const digest = contentDigest(
            new TextEncoder().encode(
              canonicalJson({
                kind: 'project-materials',
                project: projectId,
                expectedRevision,
                change,
              }),
            ),
          )
          if (
            receipt.id !== projectId ||
            receipt.requestId !== requestId ||
            receipt.digest !== digest ||
            !revisionMatches(receipt.revision) ||
            (written !== undefined && written !== receipt.revision)
          )
            throw Error(t('business.records.unknown'))
          return 'confirmed' as const
        } catch (error) {
          if (
            !submit &&
            error instanceof TeamRequestError &&
            error.status === 404 &&
            error.message === 'project_receipt_not_found'
          )
            return 'missing' as const
          throw error
        }
      },
      requestId,
    )
    if (result === 'missing') setMissing(requestId)
    if (result === 'confirmed' && book.remember(null)) saved()
  }
  function start(
    expectedRevision: number,
    change: ProjectMaterialChange['change'],
    labels: string[],
  ) {
    if (write.busy || book.pending) return
    const input = { projectId, expectedRevision, change, labels, requestId: crypto.randomUUID() }
    if (book.remember(input)) void perform(input, true)
  }
  const confirmedMissing = !!pending && missing === pending.requestId
  const canRepeat = pending?.expectedRevision === project.revision && project.state !== 'archived'
  return {
    start,
    busy: write.busy,
    blocked: write.busy || !!book.pending,
    feedback: (
      <>
        {(book.storageError || write.error || (book.pending && !pending)) && (
          <p role="alert" data-project-material-command-error>
            {book.storageError
              ? t(book.storageError)
              : write.error || t('error.browserRecoveryStorage')}
          </p>
        )}
        {pending && (
          <div data-project-material-recovery>
            <strong>
              {pending.change.kind === 'add'
                ? t('project.addSelected', { count: pending.labels.length })
                : pending.change.kind === 'remove'
                  ? t('project.remove')
                  : t('project.searchEdition') +
                    ' · ' +
                    t(pending.change.enabled ? 'status.enabled' : 'artifact.rules.disabled')}
            </strong>
            <ul>
              {pending.labels.map((label, index) => (
                <li key={index}>{label}</li>
              ))}
            </ul>
            <button
              type="button"
              disabled={write.busy}
              onClick={() => void perform(pending, false)}
            >
              {t('attention.action.recover')}
            </button>
            {confirmedMissing && (
              <>
                <p role="status">{t('recovery.noReceipt')}</p>
                {canRepeat ? (
                  <button
                    type="button"
                    disabled={write.busy}
                    onClick={() => void perform(pending, true)}
                  >
                    {t('recovery.resubmit')}
                  </button>
                ) : (
                  <p>{t('project.context.stale')}</p>
                )}
                <button
                  type="button"
                  disabled={write.busy}
                  onClick={() => {
                    if (book.remember(null)) {
                      setMissing(undefined)
                      write.clearError()
                    }
                  }}
                >
                  {t('project.discard')}
                </button>
              </>
            )}
          </div>
        )}
      </>
    ),
  }
}
