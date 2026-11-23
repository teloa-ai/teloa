import type { PoolClient } from 'pg'
import type { MaterialToolCall, MaterialToolResult } from '@teloa/protocol/node'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import type { MaterialStore } from './store.ts'
import { teamMaterials, teamMaterialVersion } from './team-use.ts'
import { searchTeamMaterials } from './retrieval.ts'

export async function readEmployeeMaterial(
  store: MaterialStore,
  c: PoolClient,
  owner: TeamScope,
  team: string,
  employee: string,
  task: string | null,
  call: Extract<MaterialToolCall, { kind: 'list' | 'search' | 'read' }>,
): Promise<MaterialToolResult> {
  if (call.kind === 'read') {
    const version = await store.content(
      await teamMaterialVersion(
        store,
        c,
        owner,
        team,
        call.documentId,
        call.version,
        employee,
        task,
      ),
    )
    if (version.digest !== call.digest) throw new HttpError(409, 'material_digest_changed')
    const chars = Array.from(version.body)
    if (call.offset > chars.length) throw new HttpError(422, 'material_offset_invalid')
    const end = Math.min(chars.length, call.offset + 4096)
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
      : await searchTeamMaterials(c, owner, team, call.query, call.after ?? null, employee)
  const items = page.items.slice(0, 32).map(({ documentId, version, title, digest, ...row }) => ({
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
