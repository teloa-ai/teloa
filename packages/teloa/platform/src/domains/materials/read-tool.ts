import type { PoolClient } from 'pg'
import type { MaterialToolCall, MaterialToolResult } from '@teloa/protocol/node'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import type { MaterialStore } from './store.ts'
import { readableProjectShare } from './project-use.ts'
import { teamMaterials, teamMaterialVersion } from './team-use.ts'
import { searchTeamMaterials } from './retrieval.ts'

export interface IssuedMaterialPassage {
  documentId: string
  version: number
  projectShareId?: string
  start: number
  end: number
}

export async function readEmployeeMaterial(
  store: MaterialStore,
  c: PoolClient,
  owner: TeamScope,
  team: string,
  employee: string,
  task: string | null,
  call: Extract<MaterialToolCall, { kind: 'list' | 'search' | 'read' }>,
  issued?: (passages: IssuedMaterialPassage[]) => Promise<void>,
  project: string | null = null,
): Promise<MaterialToolResult> {
  if (call.kind === 'read') {
    const share = await readableProjectShare(
      c,
      owner,
      project,
      team,
      employee,
      call.documentId,
      call.version,
    )
    const edition = share
      ? await store.version(c, call.documentId, call.version)
      : await teamMaterialVersion(store, c, owner, team, call.documentId, call.version, employee, {
          taskId: task,
        })
    const version = await store.content(edition)
    if (version.digest !== call.digest) throw new HttpError(409, 'material_digest_changed')
    const chars = Array.from(version.body)
    if (call.offset > chars.length) throw new HttpError(422, 'material_offset_invalid')
    const end = Math.min(chars.length, call.offset + 4096)
    if (issued && end > call.offset)
      await issued([
        {
          documentId: call.documentId,
          version: call.version,
          start: call.offset,
          end,
          ...(share ? { projectShareId: share.id } : {}),
        },
      ])
    return {
      kind: 'passage',
      documentId: call.documentId,
      version: call.version,
      digest: version.digest,
      title: version.title,
      offset: call.offset,
      text: chars.slice(call.offset, end).join(''),
      next: end < chars.length ? end : null,
    }
  }
  const page =
    call.kind === 'list'
      ? await teamMaterials(c, owner, team, call.after ?? null, employee)
      : await searchTeamMaterials(
          c,
          owner,
          team,
          call.query,
          call.after ?? null,
          employee,
          project,
          32,
          store.embeddings,
        )
  const returned = page.items.slice(0, 32)
  if (issued && call.kind === 'search') {
    const passages = returned.flatMap((row) =>
      'range' in row && row.range
        ? [
            {
              documentId: row.documentId,
              version: row.version,
              ...row.range,
              ...(row.projectShareId ? { projectShareId: row.projectShareId } : {}),
            },
          ]
        : [],
    )
    await issued(passages)
  }
  const items = returned.map(({ documentId, version, title, digest, ...row }) => ({
    documentId,
    version,
    title,
    digest,
    ...('excerpt' in row && typeof row.excerpt === 'string' ? { excerpt: row.excerpt } : {}),
  }))
  return {
    kind: 'list',
    items,
    next: page.items.length > 32 ? items.at(-1)!.documentId : page.next,
  }
}
