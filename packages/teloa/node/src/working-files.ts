import { constants, type BigIntStats } from 'node:fs'
import { open, stat as pathStat, type FileHandle } from 'node:fs/promises'
import type { KeyObject } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { WebSocket } from 'ws'
import type { WorkingFileInfo, WorkingFileQuery } from '@teloa/protocol'
import {
  checkRequestProof,
  requestProof,
  sha256,
  encodeControl,
  fileInfoHeader,
  workingFilePath,
  workingFileRequestDigest,
  officeReadTimeoutMs,
  type Pairing,
  type WorkingFileRead,
  type WorkingFileStatus,
} from '@teloa/protocol/node'
import { NodeOfficePreviews, type OfficeConverter } from './office-previews.ts'
import type { NodeWorkspace } from './workspace.ts'

class FileProblem extends Error {
  constructor(readonly reason: Exclude<WorkingFileStatus['status'], 'ready'>) {
    super(reason)
  }
}
interface Piece {
  info: WorkingFileInfo
  bytes: Buffer
}
const stamp = (s: BigIntStats) => sha256([s.dev, s.ino, s.ctimeNs, s.mtimeNs, s.size].join('/'))

/** Verify the same ordinary file before and after I/O, including a hit in the PDF cache. */
async function withFile<T>(
  workspace: NodeWorkspace,
  requested: string,
  exact: boolean,
  expectedVersion: string | null,
  read: (file: { handle: FileHandle; path: string; version: string; bytes: number }) => Promise<T>,
) {
  const path = await workspace.resolvePath(requested)
  if (exact && path !== requested) throw new FileProblem('working_file_changed')
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const stat = await handle.stat({ bigint: true })
    if (!stat.isFile() || stat.size > BigInt(Number.MAX_SAFE_INTEGER))
      throw new FileProblem('working_file_unavailable')
    const version = stamp(stat)
    if (expectedVersion && expectedVersion !== version)
      throw new FileProblem('working_file_changed')
    const result = await read({ handle, path, version, bytes: Number(stat.size) })
    const current = await workspace.resolvePath(requested).catch(() => null)
    if (
      current !== path ||
      stamp(await handle.stat({ bigint: true })) !== version ||
      stamp(await pathStat(path, { bigint: true })) !== version
    )
      throw new FileProblem('working_file_changed')
    return result
  } finally {
    await handle.close()
  }
}

async function readRange(handle: FileHandle, offset: number, length: number, signal: AbortSignal) {
  const bytes = Buffer.alloc(length)
  let received = 0
  while (received < length) {
    signal.throwIfAborted()
    const { bytesRead } = await handle.read(
      bytes,
      received,
      Math.min(1024 * 1024, length - received),
      offset + received,
    )
    if (!bytesRead) throw new FileProblem('working_file_changed')
    received += bytesRead
  }
  return bytes
}

function officeFailure(error: unknown) {
  if (error instanceof FileProblem) return error
  const code =
    error && typeof error === 'object' && 'code' in error
      ? error.code
      : error instanceof Error
        ? error.message
        : ''
  switch (code) {
    case 'failed':
      return new FileProblem('office_preview_failed')
    case 'timeout':
      return new FileProblem('office_preview_timeout')
    case 'busy':
      return new FileProblem('file_read_busy')
    case 'source-changed':
      return new FileProblem('working_file_changed')
    case 'output-too-large':
    case 'input-too-large':
      return new FileProblem('office_preview_too_large')
    case 'unsupported-format':
    case 'invalid-document':
    case 'invalid-output':
      return new FileProblem('office_preview_invalid')
    default:
      return new FileProblem('office_preview_unavailable')
  }
}

async function readPiece(
  workspace: NodeWorkspace,
  query: WorkingFileQuery,
  office: NodeOfficePreviews | undefined,
  signal: AbortSignal,
): Promise<Piece> {
  return withFile(
    workspace,
    query.path,
    !!query.exactPath,
    query.officePdfSource ?? query.version,
    async (file) => {
      let total = file.bytes,
        version = file.version
      let converted: Awaited<ReturnType<NodeOfficePreviews['get']>> | undefined
      let representation: Uint8Array | undefined
      if (query.officePdfSource) {
        if (!office) throw new FileProblem('office_preview_unavailable')
        converted = await office
          .get(
            query.path,
            {
              key: file.path,
              version,
              bytes: file.bytes,
              read: (active, maxBytes) =>
                withFile(workspace, file.path, true, file.version, async (source) => {
                  if (source.bytes > maxBytes) throw new FileProblem('office_preview_too_large')
                  return {
                    bytes: await readRange(source.handle, 0, source.bytes, active),
                    version: source.version,
                  }
                }),
            },
            signal,
          )
          .catch((error: unknown) => {
            throw officeFailure(error)
          })
        if (query.officeFontsFor && query.officeFontsFor !== converted.version)
          throw new FileProblem('working_file_changed')
        representation = query.officeFontsFor ? converted.fontData : converted.data
        total = representation.byteLength
        version = query.officeFontsFor ? converted.fontVersion : converted.version
        if (query.version && query.version !== version)
          throw new FileProblem('working_file_changed')
      }
      if (query.offset > total) throw new FileProblem('file_range_invalid')
      const length = Math.min(total - query.offset, query.limit)
      const bytes = representation
        ? Buffer.from(representation.subarray(query.offset, query.offset + length))
        : await readRange(file.handle, query.offset, length, signal)
      return {
        bytes,
        info: {
          path: file.path,
          version,
          bytes: total,
          offset: query.offset,
          length,
          digest: sha256(bytes),
          ...(converted
            ? {
                officePdfSource: file.version,
                ...(query.officeFontsFor ? { officeFontsFor: query.officeFontsFor } : {}),
                missingFontCount: converted.missingFontCount,
              }
            : {}),
        },
      }
    },
  )
}

export class NodeWorkingFiles {
  private readonly pending = new Map<
    string,
    { socket: WebSocket; piece: Piece; expires: number; timer: NodeJS.Timeout }
  >()
  private readonly active = new Map<AbortController, WebSocket>()
  readonly office?: NodeOfficePreviews
  constructor(
    private readonly workspace: NodeWorkspace,
    private readonly pairing: Pairing,
    private readonly key: KeyObject,
    office?: OfficeConverter,
  ) {
    if (office) this.office = new NodeOfficePreviews(office)
  }
  private discard(id: string) {
    const item = this.pending.get(id)
    if (item) {
      clearTimeout(item.timer)
      this.pending.delete(id)
    }
  }
  detach(socket: WebSocket) {
    for (const [active, owner] of this.active) if (socket === owner) active.abort()
    for (const [id, item] of this.pending) if (item.socket === socket) this.discard(id)
  }
  async serve(socket: WebSocket, origin: URL | undefined, command: WorkingFileRead) {
    const path = workingFilePath(command.id),
      now = Date.now()
    if (
      command.expires < now ||
      command.expires >
        now + (command.query.officePdfSource ? officeReadTimeoutMs + 5000 : 60000) ||
      !checkRequestProof(
        this.pairing.platformKey,
        command.id,
        'READ',
        path,
        workingFileRequestDigest(this.pairing.binding, command),
        command.proof,
      )
    )
      throw Error('invalid_file_read_authority')
    const status = (result: WorkingFileStatus['status']) => {
      if (socket.readyState === WebSocket.OPEN)
        socket.send(encodeControl({ type: 'workingFileStatus', id: command.id, status: result }))
    }
    if (this.pending.has(command.id)) {
      status('file_read_busy')
      return
    }
    if (this.active.size + this.pending.size >= 8) {
      status('file_read_busy')
      return
    }
    const active = new AbortController()
    this.active.set(active, socket)
    const signal = AbortSignal.any([
      active.signal,
      AbortSignal.timeout(Math.max(1, command.expires - now)),
    ])
    try {
      const piece = await readPiece(this.workspace, command.query, this.office, signal)
      if (socket.readyState !== WebSocket.OPEN || Date.now() >= command.expires) return
      if (command.transport === 'download') {
        this.discard(command.id)
        const timer = setTimeout(
          () => this.discard(command.id),
          Math.max(1, command.expires - Date.now()),
        ).unref()
        this.pending.set(command.id, { socket, piece, expires: command.expires, timer })
        status('ready')
        return
      }
      if (!origin) throw new FileProblem('file_transfer_unavailable')
      const info = fileInfoHeader(piece.info)
      const result = await fetch(new URL(path, origin), {
        method: 'PUT',
        redirect: 'error',
        signal: AbortSignal.timeout(Math.max(1, command.expires - Date.now())),
        headers: {
          'content-type': 'application/octet-stream',
          'x-teloa-file-info': info,
          'x-teloa-proof': requestProof(this.key, command.id, 'PUT', path, sha256(info)),
        },
        body: new Uint8Array(piece.bytes),
      })
      await result.body?.cancel()
      if (!result.ok) throw new FileProblem('file_transfer_unavailable')
    } catch (error) {
      status(error instanceof FileProblem ? error.reason : 'working_file_unavailable')
    } finally {
      this.active.delete(active)
    }
  }
  download(id: string, req: IncomingMessage, res: ServerResponse) {
    const item = this.pending.get(id),
      path = workingFilePath(id),
      proof = req.headers['x-teloa-proof']
    if (
      !item ||
      item.socket.readyState !== WebSocket.OPEN ||
      item.expires <= Date.now() ||
      typeof proof !== 'string' ||
      !checkRequestProof(this.pairing.platformKey, id, 'GET', path, sha256(''), proof)
    ) {
      res.writeHead(403, { 'cache-control': 'no-store' })
      res.end()
      return
    }
    this.discard(id)
    const header = fileInfoHeader(item.piece.info)
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'cache-control': 'no-store',
      'content-length': item.piece.bytes.length,
      'x-teloa-file-info': header,
      'x-teloa-proof': requestProof(this.key, id, 'RESPONSE', path, sha256(header)),
    })
    res.end(item.piece.bytes)
  }
}
