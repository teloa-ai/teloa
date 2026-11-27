import type { Context } from 'cordis'
import type { HandoffFileReader } from '../files/index.ts'
import { HttpError } from '../http/index.ts'
import { pairedToolTurn } from './tool-access.ts'

export function handoffFileReader(ctx: Context): HandoffFileReader {
  return async (client, scope, execution, reference) => {
    const { row, owner, task } = await pairedToolTurn(ctx, client, execution, scope.binding)
    const file = row.handoff_files?.find(
      (item) =>
        item.editionId === scope.editionId &&
        item.kind === scope.fileKind &&
        item.id === scope.sourceId,
    )
    if (
      task.brief?.kind !== 'handoff' ||
      !file ||
      file.bytes !== reference.bytes ||
      file.digest !== reference.digest
    )
      throw new HttpError(403, 'handoff_file_not_visible')
    const source = await ctx.handoffAccess.downloadSource(
      client,
      owner,
      task.brief.id,
      row.employee_id,
      file,
    )
    // Evidence stays in its original content file. A shared text edition is reconstructed from its pinned fields.
    return source.body
      ? { ...reference, bytes: 0, prefix: source.body }
      : { id: source.id, bytes: source.bytes, digest: source.digest }
  }
}
