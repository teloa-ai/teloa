import { versionKey, type PreparationInput, type TeamPreview } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import {
  checkPreparationTarget,
  findPreparation,
  teamApi,
  TeamRequestError,
} from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'

export function useResourcePreparation(scope: string, area: 'skill-adoption' | 'mcp-application') {
  const write = useWorkbenchWrite(scope, area)
  const { t } = useI18n()
  function confirm(input: PreparationInput, preview: TeamPreview, signal?: AbortSignal) {
    const { target, source } = input
    if (target.mode !== 'add-resources') return
    const body = { ...input, digest: preview.digest }
    return write.withRequest('/api/team-preparations', body, async (requestId, retrying) => {
      const previous = retrying ? await findPreparation(requestId, signal) : null
      signal?.throwIfAborted()
      const receipt =
        previous ?? (await teamApi.adopt({ ...body, requestId, createAnother: false }))
      checkPreparationTarget(receipt, preview.digest, target, preview.version)
      if (
        !target.selected.every((ref) => {
          const key = versionKey(ref)
          const reviewed = preview.resources.find((resource) => versionKey(resource) === key)
          const saved = receipt.team.resources.find(
            (row) => row?.resource && versionKey(row.resource) === key,
          )
          return (
            reviewed &&
            saved &&
            saved.digest === reviewed.digest &&
            (source.kind !== 'local-skill' ||
              (saved.resource.kind === 'skill' &&
                saved.resource.definition?.directory?.digest === source.digest))
          )
        })
      )
        throw new TeamRequestError(502, 'preparation_receipt_mismatch')
      return receipt
    })
  }
  return {
    confirm,
    busy: write.busy,
    clearError: write.clearError,
    error:
      write.error && (write.status === undefined || write.status >= 500)
        ? t('market.preparation.unknown')
        : write.error,
  }
}
