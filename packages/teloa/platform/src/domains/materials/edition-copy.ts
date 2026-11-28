import type { PoolClient } from 'pg'
import type { CreateMaterial, MaterialSource } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import type { MaterialStore } from './store.ts'

type CopyOrigin = Extract<CreateMaterial['source'], { kind: 'edition-copy' }>

export async function originalEdition(
  c: PoolClient,
  store: MaterialStore,
  owner: TeamScope,
  source: CopyOrigin,
  format: CreateMaterial['format'],
): Promise<Extract<MaterialSource, { kind: 'edition-copy' }>> {
  const doc = await store.document(c, owner, source.documentId)
  const original = await store.version(c, doc.id, source.version)
  if (original.teamId) throw new HttpError(404, 'original_material_not_found')
  if (original.digest !== source.digest || original.format !== format)
    throw new HttpError(409, 'material_copy_origin_changed')
  await store.content(original)
  let location: string | undefined
  if (doc.source.kind === 'tracked-markdown') {
    const file = await c.query<{ path: string }>(
      'SELECT path FROM material_file_sources WHERE document_id=$1',
      [doc.id],
    )
    location = file.rows[0]?.path
  } else if (doc.source.kind === 'file-import') location = doc.source.name
  return {
    ...source,
    title: original.title,
    bytes: original.bytes,
    ...(location ? { location } : {}),
  }
}
