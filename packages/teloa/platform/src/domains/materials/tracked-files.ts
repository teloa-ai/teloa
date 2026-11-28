import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  confirmTrackedMaterial,
  materialContent,
  previewTrackedMaterial,
  workingFilePartBytes,
  type TrackedMaterialInput,
  type TrackedMaterialPreview,
  type TrackedMaterialState,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { z } from 'zod'
import { workspaceTarget } from '../environments/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

type Source = TrackedMaterialState & {
  observed: string
  digest: string
  nodeId: string
  revoked: boolean
}
const sourceSelect = `SELECT s.environment_id AS "environmentId",COALESCE(b.profile->>'name',b.environment_id::text) AS "environmentName",
  b.node_id AS "nodeId",b.revoked_at IS NOT NULL AS revoked,s.path,s.active,s.checked_at AS "checkedAt",s.status,
  s.observed_version AS observed,d.head,v.digest FROM material_file_sources s JOIN material_documents d ON s.document_id=d.id
  JOIN material_versions v ON v.document_id=d.id AND v.version=d.head JOIN node_bindings b ON b.environment_id=s.environment_id`

export class TrackedMaterialFiles {
  constructor(private readonly ctx: Context) {}
  private async source(c: PoolClient, owner: TeamScope, id: string) {
    const r = (
      await c.query<Source>(
        sourceSelect + ' WHERE d.id::text=$1 AND d.owner_id=$2 AND d.workspace_id=$3',
        [id, owner.userId, owner.workspace.id],
      )
    ).rows[0]
    if (!r) throw new HttpError(404, 'material_source_missing')
    return r
  }
  async state(owner: TeamScope, id: string): Promise<TrackedMaterialState> {
    const src = await this.ctx.database.transaction((c) => this.source(c, owner, id))
    return {
      environmentId: src.environmentId,
      environmentName: src.environmentName,
      path: src.path,
      active: src.active,
      head: src.head,
      checkedAt: src.checkedAt,
      status: !src.active
        ? 'stopped'
        : src.revoked
          ? 'unavailable'
          : !this.ctx.nodes.online(src.nodeId)
            ? 'offline'
            : src.status,
    }
  }
  async preview(
    owner: TeamScope,
    environmentId: string,
    path: string,
    expected: string | null = null,
    exact = false,
    known?: string,
  ): Promise<TrackedMaterialPreview | null> {
    const access = () =>
      this.ctx.database.transaction((c) => workspaceTarget(c, owner, environmentId, true))
    const { nodeId } = await access()
    const read = (offset: number, version: string | null, limit = workingFilePartBytes) =>
      this.ctx.nodes.readWorkingFile(nodeId, {
        path,
        offset,
        version,
        limit,
        ...(exact ? { exactPath: true as const } : {}),
      })
    let part = await read(0, expected, known ? 1 : workingFilePartBytes)
    const info = part.info
    if (
      !previewTrackedMaterial.safeParse({ environmentId, path: info.path }).success ||
      (exact && path !== info.path)
    )
      throw new HttpError(409, 'material_source_changed')
    if (info.bytes > 512000) throw new HttpError(413, 'material_too_large')
    if (known === info.version) {
      await access()
      return null
    }
    const buffer = Buffer.alloc(info.bytes)
    for (let offset = 0; ;) {
      if (part.info.path !== info.path || part.info.bytes !== info.bytes)
        throw new HttpError(409, 'working_file_changed')
      part.bytes.copy(buffer, offset)
      offset += part.bytes.length
      if (offset === buffer.length) break
      part = await read(offset, info.version)
    }
    let body: string
    try {
      body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer)
    } catch {
      throw new HttpError(422, 'invalid_markdown_file')
    }
    const title = info.path.split(/[/\\]/u).at(-1)!
    if (title.length > 240 || !materialContent.safeParse(body).success)
      throw new HttpError(422, 'invalid_markdown_file')
    await access()
    return {
      environmentId,
      path: info.path,
      title,
      body,
      bytes: buffer.length,
      version: info.version,
      digest: sha256(buffer),
    }
  }
  async register(owner: TeamScope, input: TrackedMaterialInput, recheck: () => Promise<unknown>) {
    const proof = sha256(canonicalJson(input))
    const receipt = (
      await this.ctx.database.pool.query<{ documentId: string; digest: string; proof: string }>(
        `SELECT s.document_id AS "documentId",s.first_digest AS digest,s.registration_proof AS proof
      FROM material_file_sources s JOIN material_documents d ON d.id=s.document_id WHERE s.workspace_id=$1 AND s.request_id=$2 AND d.owner_id=$3`,
        [owner.workspace.id, input.requestId, owner.userId],
      )
    ).rows[0]
    if (receipt) {
      if (receipt.proof !== proof) throw new HttpError(409, 'material_request_changed')
      return { documentId: receipt.documentId, version: 1, digest: receipt.digest }
    }
    const item = await this.preview(owner, input.environmentId, input.path, input.version, true)
    if (!item || item.digest !== input.digest) throw new HttpError(409, 'working_file_changed')
    await recheck()
    return this.ctx.materials.write(
      owner,
      null,
      {
        requestId: input.requestId,
        title: item.title,
        format: 'markdown',
        body: item.body,
        source: { kind: 'tracked-markdown' },
      },
      undefined,
      {
        mode: 'register',
        environmentId: item.environmentId,
        path: item.path,
        version: item.version,
        registrationProof: proof,
      },
    )
  }
  private async mark(
    owner: TeamScope,
    id: string,
    src: Source,
    status: TrackedMaterialState['status'],
    version = src.observed,
  ) {
    await this.ctx.database.transaction(async (c) => {
      const current = (
        await c.query<{ status: string }>(
          `SELECT status FROM material_file_sources WHERE document_id=$1 AND active AND observed_version=$2 FOR UPDATE`,
          [id, src.observed],
        )
      ).rows[0]
      if (!current) return
      if (status === 'current') await workspaceTarget(c, owner, src.environmentId, true)
      await c.query(
        "UPDATE material_file_sources SET status=$2,observed_version=$3,checked_at=clock_timestamp(),next_check=clock_timestamp()+interval '1 minute' WHERE document_id=$1",
        [id, status, version],
      )
      if (current.status !== status)
        await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
    })
  }
  async refresh(owner: TeamScope, id: string) {
    const src = await this.ctx.database.transaction((c) => this.source(c, owner, id))
    if (!src.active) return this.state(owner, id)
    try {
      const item = await this.preview(owner, src.environmentId, src.path, null, true, src.observed)
      if (!item || item.digest === src.digest)
        await this.mark(owner, id, src, 'current', item?.version)
      else
        await this.ctx.materials.write(
          owner,
          id,
          {
            requestId: randomUUID(),
            expectedVersion: src.head,
            title: item.title,
            body: item.body,
            format: 'markdown',
          },
          undefined,
          {
            mode: 'refresh',
            previous: src.observed,
            environmentId: src.environmentId,
            path: src.path,
            version: item.version,
          },
        )
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      if (!['material_source_changed', 'material_version_changed'].includes(error.message)) {
        const status =
          error.message === 'node_offline'
            ? 'offline'
            : error.message === 'working_file_changed'
              ? 'changed'
              : 'unavailable'
        await this.mark(owner, id, src, status)
      }
    }
    return this.state(owner, id)
  }
  async stop(owner: TeamScope, id: string, head: number) {
    return this.ctx.database.transaction(async (c) => {
      const doc = await this.ctx.materials.document(c, owner, id, true)
      const src = await this.source(c, owner, id)
      if (!src.active) return { active: false }
      if (doc.head !== head) throw new HttpError(409, 'material_version_changed')
      await c.query(
        "UPDATE material_file_sources SET active=false,status='stopped',checked_at=clock_timestamp() WHERE document_id=$1",
        [id],
      )
      await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
      return { active: false }
    })
  }
  async scan() {
    const due = await this.ctx.database.pool.query<{
      id: string
      workspace: string
      owner: string
    }>(`WITH due AS (SELECT document_id FROM material_file_sources WHERE active AND next_check<=clock_timestamp()
      ORDER BY next_check,document_id LIMIT 4 FOR UPDATE SKIP LOCKED) UPDATE material_file_sources s SET next_check=clock_timestamp()+interval '1 minute'
      FROM due,material_documents d WHERE s.document_id=due.document_id AND d.id=s.document_id RETURNING s.document_id AS id,s.workspace_id AS workspace,d.owner_id AS owner`)
    await Promise.allSettled(
      due.rows.map((row) =>
        this.refresh({ userId: row.owner, workspace: { id: row.workspace } }, row.id),
      ),
    )
  }
}
export const trackedMaterialsPlugin = {
  inject: ['identity', 'database', 'materials', 'nodes', 'http'],
  apply(ctx: Context) {
    const files = new TrackedMaterialFiles(ctx),
      endpoint = '/api/materials/tracked-files'
    ctx.http.route(ctx, 'POST', endpoint + '/preview', async ({ request, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = previewTrackedMaterial.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_markdown_file')
      const result = await files.preview(owner, input.data.environmentId, input.data.path)
      await ctx.identity.requireOwnerView(request, url)
      return result
    })
    ctx.http.route(ctx, 'POST', endpoint, async ({ request, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = confirmTrackedMaterial.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_markdown_file')
      return files.register(owner, input.data, () => ctx.identity.requireOwnerView(request, url))
    })
    const path = '/api/materials/:doc/file-source'
    ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) =>
      files.state(await ctx.identity.requireOwnerView(request, url), params.doc!),
    )
    ctx.http.route(ctx, 'POST', path + '/refresh', async ({ request, params, url }) =>
      files.refresh(await ctx.identity.requireOwnerView(request, url), params.doc!),
    )
    ctx.http.route(ctx, 'POST', path + '/stop', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = z
          .strictObject({ expectedVersion: z.int().positive() })
          .safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_material_version')
      return files.stop(owner, params.doc!, input.data.expectedVersion)
    })
    let active: Promise<void> | undefined
    const timer = setInterval(() => {
      active ??= files
        .scan()
        .catch(() => {})
        .finally(() => {
          active = undefined
        })
    }, 5000).unref()
    ctx.on('dispose', () => {
      clearInterval(timer)
      return active
    })
  },
}
