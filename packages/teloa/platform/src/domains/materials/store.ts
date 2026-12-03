import type { EmbeddingLibrary } from './embedding/library.ts'
import { randomUUID } from 'node:crypto'
import { reconcileTeamEditions } from './team-editions.ts'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  CreateMaterial,
  materialFromMessage,
  MaterialDistribution,
  MaterialVersion,
  MaterialSource,
  ReviseMaterial,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { indexPassages } from './retrieval.ts'
import { editDirectory } from './library.ts'
import { originalEdition } from './edition-copy.ts'
import { readOriginalMessage } from './message-sources.ts'
import {
  guardMaterialFileWrite,
  recordMaterialFileRead,
  type MaterialFileWrite,
} from './tracked-write.ts'

type DocumentRow = { id: string; head: number; source: MaterialSource; publicKey: string }
type VersionRow = MaterialVersion & {
  fileId: string | null
  packageBody: string | null
  packageVersion: string | null
}
export const materialVersionColumns = `v.document_id AS "documentId",v.version,v.title,v.format,v.digest,v.bytes,v.created_at AS "createdAt",
  v.distributable,v.distribution_revision AS "distributionRevision",v.author,v.team_id AS "teamId"`
type Reserved = { document: string; file: string; version: number | null; hash: string }
type FromMessage = ReturnType<typeof materialFromMessage>
export class MaterialStore {
  readonly ctx: Context
  readonly embeddings: EmbeddingLibrary
  constructor(ctx: Context, embeddings: EmbeddingLibrary) {
    this.embeddings = embeddings
    this.ctx = ctx
  }
  async document(client: PoolClient, owner: TeamScope, id: string, write = false) {
    const row = (
      await client.query<DocumentRow>(
        'SELECT id,head,source,public_key AS "publicKey" FROM material_documents WHERE id::text=$1 AND workspace_id=$2 AND owner_id=$3 ' +
          (write ? 'FOR UPDATE' : 'FOR SHARE'),
        [id, owner.workspace.id, owner.userId],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'material_not_found')
    return row
  }
  async list(owner: TeamScope, before: string | null, query: string) {
    const rows = await this.ctx.database.pool.query<
      MaterialVersion & { source: DocumentRow['source'] }
    >(
      `SELECT ${materialVersionColumns},d.source FROM material_documents d JOIN material_versions v ON v.document_id=d.id AND v.version=d.head
       WHERE d.workspace_id=$1 AND d.owner_id=$2 AND ($3::text IS NULL OR d.id::text>$3) AND strpos(lower(v.title),lower($4))>0 ORDER BY d.id LIMIT 101`,
      [owner.workspace.id, owner.userId, before, query],
    )
    const items = rows.rows
      .slice(0, 100)
      .map(({ source, ...latest }) => ({ id: latest.documentId, source, latest }))
    return { items, next: rows.rows.length > 100 ? items.at(-1)!.id : null }
  }
  async history(client: PoolClient, owner: TeamScope, id: string, before: number | null) {
    const doc = await this.document(client, owner, id)
    const result = await client.query<MaterialVersion>(
      `SELECT ${materialVersionColumns} FROM material_versions v WHERE document_id=$1 AND team_id IS NULL AND ($2::int IS NULL OR version<$2) ORDER BY version DESC LIMIT 101`,
      [doc.id, before],
    )
    const versions = result.rows.slice(0, 100)
    return {
      documentId: doc.id,
      source: doc.source,
      head: doc.head,
      versions,
      next: result.rows.length > 100 ? versions.at(-1)!.version : null,
    }
  }
  async version(client: PoolClient, id: string, version: number) {
    const row = (
      await client.query<VersionRow>(
        `SELECT ${materialVersionColumns},v.file_id AS "fileId",p.definition->'definition'->>'body' AS "packageBody",p.version AS "packageVersion" FROM material_versions v LEFT JOIN team_versions p ON p.id=v.package_version_id WHERE v.document_id=$1 AND v.version=$2`,
        [id, version],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'material_version_missing')
    return row
  }
  async content(row: VersionRow) {
    const { fileId, packageBody, packageVersion, ...version } = row
    if (packageBody !== null && packageVersion !== null) {
      if (
        sha256(packageBody) !== version.digest ||
        Buffer.byteLength(packageBody) !== version.bytes
      )
        throw new HttpError(409, 'material_digest_changed')
      return { ...version, packageVersion, body: packageBody }
    }
    if (!fileId) throw new HttpError(409, 'material_content_missing')
    const bytes = await this.ctx.files.content.read({
      id: fileId,
      bytes: row.bytes,
      digest: row.digest,
    })
    return { ...version, body: bytes.toString('utf8') }
  }
  async write(
    owner: TeamScope,
    id: string | null,
    input:
      | CreateMaterial
      | FromMessage
      | ReviseMaterial
      | (Omit<CreateMaterial, 'source'> & {
          source: Extract<MaterialSource, { kind: 'tracked-markdown' | 'project-retrospective' }>
        }),
    execution?: {
      team: string
      employee?: string
      turn?: string
      authorize: (c: PoolClient) => Promise<void>
    },
    file?: MaterialFileWrite,
    placeInTeam?: {
      teamId: string
      authorize: (c: PoolClient) => Promise<void>
      save: (c: PoolClient, result: { documentId: string; version: number }) => Promise<void>
    },
  ) {
    const bytes = Buffer.from(input.body)
    if (bytes.length > 512000) throw new HttpError(413, 'material_too_large')
    const inputDigest = sha256(
        canonicalJson({
          id,
          input,
          ...(file ? { file } : {}),
          ...(placeInTeam ? { teamId: placeInTeam.teamId } : {}),
          ...(execution
            ? {
                team: execution.team,
                employee: execution.employee ?? null,
                turn: execution.turn ?? null,
              }
            : {}),
        }),
      ),
      digest = sha256(bytes)
    const select =
      'SELECT document_id AS document,file_id AS file,version,input_digest AS hash FROM material_write_requests WHERE workspace_id=$1 AND request_id=$2 FOR UPDATE'
    const key = [owner.workspace.id, input.requestId]
    // Reserve a stable file ID before writing bytes, so an interrupted publish can resume in place.
    await this.ctx.database.transaction(async (client) => {
      if (id) await this.document(client, owner, id)
      if (execution) await execution.authorize(client)
      const reserved = await client.query(
        'INSERT INTO material_write_requests(workspace_id,request_id,input_digest,document_id,file_id)VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
        [...key, inputDigest, id ?? randomUUID(), randomUUID()],
      )
      if (placeInTeam && reserved.rowCount) await placeInTeam.authorize(client)
    })
    return this.ctx.database.transaction(async (client) => {
      const doc = id ? await this.document(client, owner, id, true) : null
      if (execution) await execution.authorize(client)
      const receipt = (await client.query<Reserved>(select, key)).rows[0]!
      if (receipt.hash !== inputDigest) throw new HttpError(409, 'material_request_changed')
      if (receipt.version !== null)
        return { documentId: receipt.document, version: receipt.version, digest }
      if ('destination' in input) {
        const origin = input.source.message
        const message = await readOriginalMessage(client, owner, origin)
        if (
          origin.end > message.body.length ||
          message.body.slice(origin.start, origin.end) !== input.body
        )
          throw new HttpError(409, 'material_message_changed')
      }
      if (file || (!execution && doc?.source.kind === 'tracked-markdown'))
        await guardMaterialFileWrite(client, owner, id, file)
      let next = 1,
        originalBase: number | null = null
      if ('expectedVersion' in input) {
        if (!doc) throw new HttpError(404, 'material_not_found')
        let head = doc.head
        if (execution) {
          const use = (
            await client.query<{
              version: number | null
              local_version: number | null
              base_version: number | null
            }>(
              'SELECT version,local_version,base_version FROM material_team_uses WHERE team_id=$1 AND document_id=$2 AND active FOR UPDATE',
              [execution.team, doc.id],
            )
          ).rows[0]
          if (!use) throw new HttpError(404, 'team_material_not_found')
          head = use.local_version ?? use.version ?? doc.head
          originalBase = use.base_version ?? use.version ?? doc.head
        }
        if (head !== input.expectedVersion) throw new HttpError(409, 'material_version_changed')
        next = (
          await client.query<{ next: number }>(
            'SELECT COALESCE(max(version),0)+1 AS next FROM material_versions WHERE document_id=$1',
            [doc.id],
          )
        ).rows[0]!.next
        if (!execution)
          await client.query('UPDATE material_documents SET head=$2 WHERE id=$1', [doc.id, next])
      } else {
        const source =
          input.source.kind === 'edition-copy'
            ? await originalEdition(client, this, owner, input.source, input.format)
            : input.source
        await client.query(
          'INSERT INTO material_documents(id,workspace_id,owner_id,public_key,source,head)VALUES($1,$2,$3,$4,$5,1)',
          [receipt.document, owner.workspace.id, owner.userId, randomUUID(), source],
        )
      }
      const placedInFolder = 'destination' in input && input.destination.folder
      if (placedInFolder) {
        await editDirectory(client, this, owner, {
          requestId: input.requestId,
          expectedRevision: input.destination.directoryRevision,
          change: { kind: 'place', document: receipt.document, folder: input.destination.folder },
        })
      }
      await this.ctx.files.content.publish({ id: receipt.file, bytes: bytes.length, digest }, bytes)
      await client.query(
        'INSERT INTO material_versions(document_id,version,title,format,file_id,digest,bytes,author,team_id,base_version)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [
          receipt.document,
          next,
          input.title,
          input.format,
          receipt.file,
          digest,
          bytes.length,
          execution?.employee
            ? { kind: 'employee', id: execution.employee, turnId: execution.turn }
            : file?.mode === 'refresh'
              ? { kind: 'source', id: receipt.document }
              : { kind: 'owner', id: owner.userId },
          execution?.team ?? null,
          originalBase,
        ],
      )
      if (execution)
        await client.query(
          'UPDATE material_team_uses SET local_version=$3,base_version=$4,revision=revision+1 WHERE team_id=$1 AND document_id=$2',
          [execution.team, receipt.document, next, originalBase],
        )
      if (file)
        await recordMaterialFileRead(client, owner, receipt.document, input.requestId, digest, file)
      await reconcileTeamEditions(client, owner, receipt.document)
      await indexPassages(client, receipt.document, next, input.body)
      if (placeInTeam)
        await placeInTeam.save(client, { documentId: receipt.document, version: next })
      await client.query(
        'UPDATE material_write_requests SET version=$3 WHERE workspace_id=$1 AND request_id=$2',
        [...key, next],
      )
      // Filing the document already publishes the same change in this transaction.
      if (!placedInFolder)
        await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
      return { documentId: receipt.document, version: next, digest }
    })
  }
  async distribution(
    client: PoolClient,
    owner: TeamScope,
    id: string,
    version: number,
    input: MaterialDistribution,
  ) {
    await this.document(client, owner, id, true)
    const found = await this.version(client, id, version)
    if (found.distributionRevision !== input.expectedRevision) {
      if (
        found.distributionRevision === input.expectedRevision + 1 &&
        found.distributable === input.allowed
      )
        return { allowed: found.distributable, revision: found.distributionRevision }
      throw new HttpError(409, 'material_distribution_changed')
    }
    const changed = await client.query<{ revision: number }>(
      'UPDATE material_versions SET distributable=$3,distribution_revision=distribution_revision+1 WHERE document_id=$1 AND version=$2 RETURNING distribution_revision AS revision',
      [id, version, input.allowed],
    )
    return { allowed: input.allowed, revision: changed.rows[0]!.revision }
  }
}
