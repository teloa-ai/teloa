import { randomBytes, randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import { EventEmitter } from 'node:events'
import type { IncomingMessage } from 'node:http'
import type { PoolClient } from 'pg'
import { skillDirectoryLimits } from '@teloa/protocol'
import {
  canonicalJson,
  checkRequestProof,
  contentDigest,
  eventSizeLimit,
  executionEventData,
  filePartBytes,
  fileSizeLimit,
  fileRefSchema,
  sha256,
  type Binding,
  type FileGrant,
  type FileOffer,
  type FilePurpose,
  type FileRef,
  type HandoffDownload,
  type DeliveredHandoffFile,
  type PersistentEvent,
  type ReferencedEvent,
} from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { Database } from '../storage/index.ts'
import { discardExpiredConversationUploads } from './conversation-uploads.ts'
import { ContentFiles } from './content.ts'
import { chunkDigest, requestBytes, sizeOf } from './parts.ts'

type SchemaPurpose = { kind: 'mcp-input-schema'; grantId: string; binding: Binding }
type HandoffPurpose = {
  kind: 'handoff-input'
  binding: Binding
  editionId: string
  sourceId: string
  fileKind: HandoffDownload['kind']
}
type StoredPurpose =
  FilePurpose | { kind: 'skill-program'; invocationId: string } | SchemaPurpose | HandoffPurpose
type FileRow = {
  id: string
  execution_id: string
  node_id: string
  workspace_id: string
  purpose: StoredPurpose
  bytes: string
  digest: string
  complete: boolean
  staged: boolean
}
type FileScope = Pick<Binding, 'nodeId' | 'workspaceId' | 'environmentId' | 'userId'>
type ExecutionFileScope = FileScope & { executionId: string }
export type ProgramFileReader = (
  client: PoolClient,
  invocationId: string,
  executionId: string,
  nodeId: string,
  file: FileRef,
) => Promise<FileRef & { prefix?: Buffer }>
export type SchemaFileReader = (
  client: PoolClient,
  scope: SchemaPurpose,
  executionId: string,
  file: FileRef,
) => Promise<Buffer>
export type HandoffFileReader = (
  client: PoolClient,
  scope: HandoffPurpose,
  execution: string,
  file: FileRef,
) => Promise<FileRef & { prefix?: Buffer }>
type FileProof = Pick<IncomingMessage, 'method' | 'headers'>
const ref = (row: FileRow): FileRef => ({
  id: row.id,
  bytes: Number(row.bytes),
  digest: row.digest,
})
const hashPattern = /^[0-9a-f]{64}$/
const parameterAccess = ` AND (f.purpose->>'kind'<>'parameters' OR EXISTS(
  SELECT 1 FROM work_operations op JOIN work_approvals a ON a.operation_id=op.id LEFT JOIN tool_grants g ON g.id=op.grant_id
  LEFT JOIN work_action_rights rights ON rights.operation_id=op.id
  WHERE op.id=f.id AND op.execution_id=f.execution_id AND
    (g.id IS NOT NULL AND g.revoked_at IS NULL OR rights.may_inspect) AND
    (op.state='issued' OR (a.state='approved' AND a.expires_at>clock_timestamp() AND (g.id IS NOT NULL OR rights.may_write)
      AND (a.delegated_rule IS NULL OR EXISTS(SELECT 1 FROM matching_approval_delegations m WHERE m.operation_id=op.id AND m.rule_id=a.delegated_rule))))))
  AND (f.purpose->>'kind'<>'input' OR NOT EXISTS(SELECT 1 FROM private_question_runs j WHERE j.conversation_id=e.conversation_id)
    OR EXISTS(SELECT 1 FROM active_private_questions j WHERE j.conversation_id=e.conversation_id AND j.request_id=e.request_id AND j.environment_id=n.environment_id))`
const bad = (reason: string) => new HttpError(409, reason)
function matches(row: FileRow, file: FileRef) {
  return row.id === file.id && row.digest === file.digest && Number(row.bytes) === file.bytes
}
export class FileStore {
  private readonly db: Database
  private programFileReader: ProgramFileReader | undefined
  private schemaFileReader: SchemaFileReader | undefined
  private handoffFileReader: HandoffFileReader | undefined
  readonly content: ContentFiles
  readonly receipts = new EventEmitter<{
    verified: [string, { type: 'fileReceipt'; executionId: string; file: FileRef }]
  }>()
  constructor(db: Database, root?: string) {
    this.db = db
    this.content = new ContentFiles(root)
  }
  registerProgramFileReader(ctx: Context, reader: ProgramFileReader) {
    this.programFileReader = reader
    ctx.on('dispose', () => {
      if (this.programFileReader === reader) this.programFileReader = undefined
    })
  }
  registerSchemaFileReader(ctx: Context, reader: SchemaFileReader) {
    this.schemaFileReader = reader
    ctx.on('dispose', () => {
      if (this.schemaFileReader === reader) this.schemaFileReader = undefined
    })
  }
  registerHandoffFileReader(ctx: Context, reader: HandoffFileReader) {
    this.handoffFileReader = reader
    ctx.on('dispose', () => {
      if (this.handoffFileReader === reader) this.handoffFileReader = undefined
    })
  }
  async attachHandoffInputs(
    client: PoolClient,
    binding: Binding,
    execution: string,
    files: HandoffDownload[],
  ) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      'handoff-input:' + execution,
    ])
    const deliveries: DeliveredHandoffFile[] = []
    for (const file of files) {
      const purpose: HandoffPurpose = {
        kind: 'handoff-input',
        binding,
        fileKind: file.kind,
        editionId: file.editionId,
        sourceId: file.id,
      }
      const prior = (
        await client.query<FileRow>(
          'SELECT * FROM execution_files WHERE execution_id=$1 AND node_id=$2 AND purpose=$3::jsonb AND complete LIMIT 1',
          [execution, binding.nodeId, JSON.stringify(purpose)],
        )
      ).rows[0]
      const transfer: FileRef = {
        id: prior?.id ?? randomUUID(),
        digest: file.digest,
        bytes: file.bytes,
      }
      if (prior) {
        if (!matches(prior, transfer)) throw bad('handoff_material_changed')
      } else {
        await this.register(client, binding, execution, transfer, purpose)
        await client.query('UPDATE execution_files SET complete=true WHERE id=$1', [transfer.id])
      }
      deliveries.push({ ...file, transferId: transfer.id })
    }
    return deliveries
  }
  private async downloadSource(client: PoolClient, row: FileRow) {
    const file = ref(row)
    if (row.purpose.kind === 'handoff-input') {
      if (!this.handoffFileReader || row.purpose.binding.nodeId !== row.node_id)
        throw new HttpError(403, 'read_not_authorized')
      return this.handoffFileReader(client, row.purpose, row.execution_id, file)
    }
    if (row.purpose.kind === 'mcp-input-schema') {
      if (!this.schemaFileReader || row.node_id !== row.purpose.binding.nodeId)
        throw new HttpError(403, 'read_not_authorized')
      const prefix = await this.schemaFileReader(client, row.purpose, row.execution_id, file)
      if (prefix.length !== file.bytes || sha256(prefix) !== file.digest)
        throw new HttpError(403, 'read_not_authorized')
      return { ...file, bytes: 0, prefix }
    }
    if (row.purpose.kind !== 'skill-program') return file
    if (!this.programFileReader) throw new HttpError(403, 'read_not_authorized')
    return this.programFileReader(
      client,
      row.purpose.invocationId,
      row.execution_id,
      row.node_id,
      file,
    )
  }
  async attachProgramInput(
    client: PoolClient,
    binding: Binding,
    executionId: string,
    invocationId: string,
    file: FileRef,
  ) {
    // This scoped reference borrows the fixed resource bytes. Each part checks the live grant.
    await this.register(client, binding, executionId, file, { kind: 'skill-program', invocationId })
    await client.query('UPDATE execution_files SET complete=true WHERE id=$1', [file.id])
  }
  async attachMcpSchema(
    client: PoolClient,
    binding: Binding,
    executionId: string,
    grantId: string,
    bytes: Buffer,
  ) {
    const digest = sha256(bytes)
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      'mcp-schema:' + executionId + ':' + grantId,
    ])
    const previous = await client.query<FileRow>(
      "SELECT * FROM execution_files WHERE execution_id=$1 AND node_id=$2 AND purpose->>'kind'='mcp-input-schema' AND purpose->>'grantId'=$3 AND digest=$4 AND complete LIMIT 1",
      [executionId, binding.nodeId, grantId, digest],
    )
    if (previous.rows[0]) return ref(previous.rows[0])
    const file = { id: randomUUID(), bytes: bytes.length, digest }
    await this.register(client, binding, executionId, file, {
      kind: 'mcp-input-schema',
      grantId,
      binding,
    })
    await client.query('UPDATE execution_files SET complete=true WHERE id=$1', [file.id])
    return file
  }
  async isProgramInput(client: PoolClient, binding: Binding, executionId: string, fileId: string) {
    const result = await client.query(
      "SELECT 1 FROM execution_files WHERE id=$1 AND execution_id=$2 AND node_id=$3 AND workspace_id=$4 AND purpose->>'kind' IN ('skill-program','mcp-input-schema')",
      [fileId, executionId, binding.nodeId, binding.workspaceId],
    )
    return !!result.rowCount
  }
  async register(
    client: PoolClient,
    binding: FileScope,
    executionId: string,
    file: FileRef,
    purpose: StoredPurpose,
  ) {
    if (!this.content.root) throw new HttpError(503, 'content_storage_unavailable')
    const limit =
      purpose.kind === 'handoff-input'
        ? fileSizeLimit
        : purpose.kind === 'skill-program'
          ? skillDirectoryLimits.totalBytes
          : eventSizeLimit
    if (purpose.kind !== 'attachment' && file.bytes > limit)
      throw new HttpError(413, 'event_content_too_large')
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      'files:' + binding.workspaceId,
    ])
    const run = (
      await client.query<{ state: string; is_side: boolean }>(
        `SELECT e.state,c.is_side FROM executions e JOIN node_bindings n ON n.node_id=e.node_id JOIN conversations c ON c.id=e.conversation_id
      WHERE e.id=$1 AND n.node_id=$2 AND n.environment_id=$3 AND c.owner_id=$4 AND c.workspace_id=$5 AND n.revoked_at IS NULL FOR SHARE OF e,n`,
        [executionId, binding.nodeId, binding.environmentId, binding.userId, binding.workspaceId],
      )
    ).rows[0]
    if (!run || ['cancelled', 'failed'].includes(run.state))
      throw new HttpError(403, 'transfer_not_authorized')
    if (run.is_side && !['event', 'input'].includes(purpose.kind))
      throw new HttpError(403, 'transfer_not_authorized')
    const existing = (
      await client.query<FileRow>('SELECT * FROM execution_files WHERE id=$1 FOR UPDATE', [file.id])
    ).rows[0]
    if (existing) {
      if (
        existing.execution_id !== executionId ||
        existing.node_id !== binding.nodeId ||
        !matches(existing, file) ||
        canonicalJson(existing.purpose) !== canonicalJson(purpose)
      )
        throw bad('file_offer_conflict')
      if (existing.staged) return existing
    }
    if (run.state === 'completed') throw new HttpError(403, 'execution_closed')
    const quota = (
      await client.query<{ count: number; bytes: string }>(
        `SELECT count(*)::int AS count,COALESCE(sum(bytes),0)::text AS bytes FROM execution_files WHERE workspace_id=$1 AND staged AND NOT complete`,
        [binding.workspaceId],
      )
    ).rows[0]!
    if (quota.count >= 32 || Number(quota.bytes) + file.bytes > 512 * 1024 * 1024)
      throw new HttpError(429, 'pending_file_quota')
    if (existing) {
      await this.content.discard(existing.id)
      return (
        await client.query<FileRow>(
          'UPDATE execution_files SET staged=true,cleaned_at=NULL,touched_at=now() WHERE id=$1 RETURNING *',
          [file.id],
        )
      ).rows[0]!
    }
    return (
      await client.query<FileRow>(
        'INSERT INTO execution_files(id,execution_id,node_id,workspace_id,purpose,bytes,digest) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',
        [
          file.id,
          executionId,
          binding.nodeId,
          binding.workspaceId,
          purpose,
          file.bytes,
          file.digest,
        ],
      )
    ).rows[0]!
  }
  private async receivedParts(client: PoolClient, row: FileRow) {
    if (row.complete) return []
    const { rows } = await client.query<{ number: number }>(
      'SELECT number FROM execution_file_parts WHERE file_id=$1 ORDER BY number',
      [row.id],
    )
    return rows.map((part) => part.number)
  }
  async uploadProgress(request: FileProof, id: string, path: string) {
    return this.db.transaction(async (client) => {
      const row = await this.authorize(client, request, id, path, 'upload', sha256(''))
      return {
        executionId: row.execution_id,
        file: ref(row),
        complete: row.complete,
        received: await this.receivedParts(client, row),
      }
    })
  }
  private async grant(
    client: PoolClient,
    row: FileRow,
    direction: FileGrant['direction'],
  ): Promise<FileGrant> {
    await client.query('UPDATE execution_files SET touched_at=now() WHERE id=$1', [row.id])
    await client.query('DELETE FROM execution_file_grants WHERE expires_at<=now()')
    const token = randomBytes(32).toString('base64url')
    const { rows } = await client.query<{ expires_at: Date }>(
      "INSERT INTO execution_file_grants(token_hash,file_id,direction,expires_at) VALUES($1,$2,$3,now()+interval '5 minutes') RETURNING expires_at",
      [sha256(token), row.id, direction],
    )
    return {
      type: 'fileGrant',
      executionId: row.execution_id,
      file: ref(row),
      direction,
      partBytes: filePartBytes,
      token,
      expiresAt: rows[0]!.expires_at.toISOString(),
      received: await this.receivedParts(client, row),
      complete: row.complete,
    }
  }
  async offer(binding: Binding, offer: FileOffer) {
    if (offer.purpose.kind === 'event' && offer.purpose.eventId !== offer.file.id)
      throw bad('event_file_id_mismatch')
    return this.db.transaction(async (client) => {
      const reserved = await client.query(
        'SELECT 1 FROM conversation_attachment_uploads WHERE file_id=$1',
        [offer.file.id],
      )
      if (reserved.rowCount) throw new HttpError(403, 'transfer_not_authorized')
      return this.grant(
        client,
        await this.register(client, binding, offer.executionId, offer.file, offer.purpose),
        'upload',
      )
    })
  }
  async publish(
    client: PoolClient,
    binding: FileScope,
    executionId: string,
    id: string,
    purpose: FilePurpose,
    bytes: Buffer,
  ) {
    const file = { id, digest: sha256(bytes), bytes: bytes.length }
    const row = await this.register(client, binding, executionId, file, purpose)
    if (!row.complete) {
      await this.content.publish(file, bytes)
      await client.query('UPDATE execution_files SET complete=true WHERE id=$1', [id])
    }
    return file
  }
  async verifyParameters(
    client: PoolClient,
    executionId: string,
    operationId: string,
    parameters: unknown,
  ) {
    const row = (
      await client.query<FileRow>(
        "SELECT * FROM execution_files WHERE execution_id=$1 AND id=$2 AND purpose->>'kind'='parameters' AND complete FOR SHARE",
        [executionId, operationId],
      )
    ).rows[0]
    if (!row || row.digest !== sha256(canonicalJson(parameters)))
      throw bad('approval_parameters_unavailable')
    try {
      await this.content.read(ref(row))
    } catch {
      throw bad('approval_parameters_unavailable')
    }
    return ref(row)
  }
  async readGrant(binding: Binding, executionId: string, file: FileRef) {
    return this.db.retryRolledBackTransaction(async (client) => {
      const row = (
        await client.query<FileRow>(
          `SELECT f.* FROM execution_files f JOIN executions e ON e.id=f.execution_id JOIN node_bindings n ON n.node_id=f.node_id
        WHERE f.id=$1 AND e.id=$2 AND n.node_id=$3 AND n.owner_id=$4 AND n.workspace_id=$5 AND n.environment_id=$6 AND n.revoked_at IS NULL
        AND e.state NOT IN ('cancelled','failed') AND f.complete
        AND (f.purpose->>'kind' IN ('input','parameters','skill-program','mcp-input-schema','handoff-input') OR (e.state<>'completed' AND f.purpose->>'kind'='attachment' AND EXISTS(
          SELECT 1 FROM conversation_attachment_uploads u WHERE u.file_id=f.id AND u.message_id=e.input_id AND u.complete)))` +
            parameterAccess +
            ' FOR UPDATE OF f FOR SHARE OF n,e',
          [
            file.id,
            executionId,
            binding.nodeId,
            binding.userId,
            binding.workspaceId,
            binding.environmentId,
          ],
        )
      ).rows[0]
      if (!row || !matches(row, file)) throw new HttpError(403, 'read_not_authorized')
      await this.downloadSource(client, row)
      return this.grant(client, row, 'download')
    })
  }
  async link(client: PoolClient, b: Binding, executionId: string, file: FileRef) {
    const result = await client.query(
      `UPDATE execution_files SET linked_at=COALESCE(linked_at,now()) WHERE id=$1 AND execution_id=$2 AND node_id=$3 AND workspace_id=$4 AND complete AND digest=$5 AND bytes=$6 AND purpose->>'kind'='attachment'`,
      [file.id, executionId, b.nodeId, b.workspaceId, file.digest, file.bytes],
    )
    if (!result.rowCount) throw bad('attachment_not_available')
  }
  async attachment(
    owner: { userId: string; workspace: { id: string } },
    id: string,
    client?: PoolClient,
  ) {
    const row = (
      await (client ?? this.db.pool).query<FileRow>(
        `SELECT f.* FROM execution_files f JOIN executions e ON e.id=f.execution_id JOIN main_conversations c ON c.id=e.conversation_id
      WHERE f.id::text=$1 AND c.owner_id=$2 AND c.workspace_id=$3 AND f.complete AND f.linked_at IS NOT NULL AND f.purpose->>'kind'='attachment'`,
        [id, owner.userId, owner.workspace.id],
      )
    ).rows[0]
    if (!row || row.purpose.kind !== 'attachment') throw new HttpError(404, 'attachment_not_found')
    return { file: ref(row), name: row.purpose.name, executionId: row.execution_id }
  }
  async collect() {
    if (!this.content.root) return
    await this.collectPurged()
    await discardExpiredConversationUploads(this.db, this.content)
    await this.db.transaction(async (client) => {
      const stale = await client.query<{
        id: string
      }>(`SELECT f.id FROM execution_files f WHERE staged AND linked_at IS NULL
        AND touched_at<now()-interval '1 day' AND purpose->>'kind' IN ('attachment','event','skill-program','mcp-input-schema')
        AND NOT EXISTS(SELECT 1 FROM execution_file_grants g WHERE g.file_id=f.id AND g.expires_at>now())
        AND NOT EXISTS(SELECT 1 FROM execution_events e WHERE e.id=f.id)
        AND NOT EXISTS(SELECT 1 FROM artifact_publication_files p WHERE p.stored_id=f.id)
        ORDER BY touched_at LIMIT 32 FOR UPDATE OF f SKIP LOCKED`)
      const ids = stale.rows.map((row) => row.id)
      await client.query(
        'UPDATE execution_files SET staged=false,complete=false,cleaned_at=NULL WHERE id=ANY($1::uuid[])',
        [ids],
      )
      await client.query('DELETE FROM execution_file_parts WHERE file_id=ANY($1::uuid[])', [ids])
      await client.query('DELETE FROM execution_file_grants WHERE expires_at<=now()')
    })
    // Clearing metadata first lets cleanup safely resume after a crash. Reopening the same ID takes the same row lock.
    await this.db.transaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        'SELECT f.id FROM execution_files f WHERE NOT staged AND cleaned_at IS NULL AND NOT EXISTS(SELECT 1 FROM artifact_publication_files p WHERE p.stored_id=f.id) LIMIT 32 FOR UPDATE OF f SKIP LOCKED',
      )
      for (const row of rows) await this.content.discard(row.id)
      await client.query('UPDATE execution_files SET cleaned_at=now() WHERE id=ANY($1::uuid[])', [
        rows.map((row) => row.id),
      ])
    })
  }
  async collectPurged() {
    await this.db.transaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `SELECT id FROM team_purged_files ORDER BY id LIMIT 32 FOR UPDATE SKIP LOCKED`,
      )
      for (const row of rows) await this.content.discard(row.id)
      if (rows.length)
        await client.query('DELETE FROM team_purged_files WHERE id=ANY($1::uuid[])', [
          rows.map((row) => row.id),
        ])
    })
  }
  private async authorize(
    client: PoolClient,
    request: FileProof,
    id: string,
    path: string,
    direction: FileGrant['direction'],
    digest: string,
    scope?: ExecutionFileScope,
  ) {
    if (!fileRefSchema.shape.id.safeParse(id).success) throw new HttpError(404, 'file_not_found')
    const token = /^Bearer ([\w-]{43})$/.exec(request.headers.authorization ?? '')?.[1]
    if (!token || !hashPattern.test(digest)) throw new HttpError(401, 'file_proof_required')
    const row = (
      await client.query<
        FileRow & { public_key: string; owner_id: string; environment_id: string }
      >(
        `SELECT f.*,n.public_key,n.owner_id,n.environment_id FROM execution_file_grants g JOIN execution_files f ON f.id=g.file_id
      JOIN node_bindings n ON n.node_id=f.node_id JOIN executions e ON e.id=f.execution_id WHERE g.token_hash=$1 AND f.id=$2 AND g.direction=$3
      AND g.expires_at>clock_timestamp() AND n.revoked_at IS NULL AND e.state NOT IN ('cancelled','failed')
      AND (g.direction<>'download' OR f.purpose->>'kind'<>'attachment' OR (e.state<>'completed' AND EXISTS(
        SELECT 1 FROM conversation_attachment_uploads u WHERE u.file_id=f.id AND u.message_id=e.input_id AND u.complete)))` +
          parameterAccess +
          ' FOR UPDATE OF f FOR SHARE OF n,e',
        [sha256(token), id, direction],
      )
    ).rows[0]
    if (
      !row ||
      (scope &&
        (row.execution_id !== scope.executionId ||
          row.node_id !== scope.nodeId ||
          row.workspace_id !== scope.workspaceId ||
          row.owner_id !== scope.userId ||
          row.environment_id !== scope.environmentId)) ||
      !checkRequestProof(
        row.public_key,
        token,
        request.method!,
        path,
        digest,
        String(request.headers['x-teloa-proof'] ?? ''),
      )
    )
      throw new HttpError(403, 'file_proof_rejected')
    return row
  }
  async put(request: IncomingMessage, id: string, number: number, path: string) {
    return this.storePart(request, id, number, path, chunkDigest(request), (size) =>
      requestBytes(request, size),
    )
  }
  async storePart(
    request: FileProof,
    id: string,
    number: number,
    path: string,
    digest: string,
    read: (size: number) => Promise<Buffer>,
    scope?: ExecutionFileScope,
  ) {
    // Never hold a database lock across a network read. Recheck the live grant before committing.
    const size = await this.db.transaction(async (client) =>
      sizeOf(ref(await this.authorize(client, request, id, path, 'upload', digest, scope)), number),
    )
    const bytes = await read(size)
    if (bytes.length !== size || sha256(bytes) !== digest)
      throw new HttpError(422, 'chunk_digest_mismatch')
    return this.db.transaction(async (client) => {
      const row = await this.authorize(client, request, id, path, 'upload', digest, scope),
        file = ref(row)
      const existing = (
        await client.query<{ digest: string }>(
          'SELECT digest FROM execution_file_parts WHERE file_id=$1 AND number=$2',
          [id, number],
        )
      ).rows[0]
      if (existing && existing.digest !== digest) throw bad('chunk_conflict')
      if (!existing) {
        if (row.complete) throw bad('file_sealed')
        await this.content.writePart(file, number, bytes)
        await client.query(
          'INSERT INTO execution_file_parts(file_id,number,bytes,digest) VALUES($1,$2,$3,$4)',
          [id, number, bytes.length, digest],
        )
      }
      return { number, digest }
    })
  }
  async complete(request: FileProof, id: string, path: string, scope?: ExecutionFileScope) {
    const result = await this.db.transaction(async (client) => {
      const row = await this.authorize(client, request, id, path, 'upload', sha256(''), scope),
        file = ref(row)
      const parts = (
        await client.query<{ number: number; bytes: number; digest: string }>(
          'SELECT number,bytes,digest FROM execution_file_parts WHERE file_id=$1 ORDER BY number',
          [id],
        )
      ).rows
      if (!row.complete) {
        if (
          parts.length !== Math.ceil(file.bytes / filePartBytes) ||
          parts.some((p, i) => p.number !== i || p.bytes !== sizeOf(file, i))
        )
          throw bad('file_incomplete')
        await this.content.assemble(file, parts)
        await client.query('UPDATE execution_files SET complete=true WHERE id=$1', [id])
      }
      return {
        receipt: { type: 'fileReceipt' as const, executionId: row.execution_id, file },
        nodeId: row.node_id,
        parts: parts.map((p) => p.number),
      }
    })
    // Committed rows retain their digests for duplicate requests after the staged bytes are collected.
    await this.content.discardParts(id, result.parts)
    this.receipts.emit('verified', result.nodeId, result.receipt)
    return result.receipt
  }
  async download(
    request: FileProof,
    id: string,
    number: number,
    path: string,
    scope?: ExecutionFileScope,
  ) {
    return this.db.retryRolledBackTransaction(async (client) => {
      const row = await this.authorize(client, request, id, path, 'download', sha256(''), scope)
      if (!row.complete) throw bad('file_incomplete')
      const bytes = await this.content.part(await this.downloadSource(client, row), number)
      return { bytes, digest: contentDigest(sha256(bytes)) }
    })
  }
  async resolve(client: PoolClient, b: Binding, frame: ReferencedEvent): Promise<PersistentEvent> {
    const file = frame.data.file
    const row = (
      await client.query<FileRow>(
        'UPDATE execution_files SET linked_at=COALESCE(linked_at,now()) WHERE id=$1 AND execution_id=$2 AND node_id=$3 AND workspace_id=$4 AND complete RETURNING *',
        [file.id, frame.executionId, b.nodeId, b.workspaceId],
      )
    ).rows[0]
    if (
      !row ||
      !matches(row, file) ||
      row.purpose.kind !== 'event' ||
      row.purpose.eventId !== frame.eventId ||
      row.purpose.seq !== frame.seq
    )
      throw bad('event_content_unavailable')
    let value: unknown
    try {
      value = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(await this.content.read(file)),
      )
    } catch {
      throw bad('event_content_unavailable')
    }
    const data = executionEventData.safeParse(value)
    if (!data.success) throw bad('invalid_event_content')
    return { ...frame, data: data.data }
  }
}
