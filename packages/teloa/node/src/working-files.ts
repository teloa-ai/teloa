import { constants, type BigIntStats } from 'node:fs'
import { open, stat as pathStat } from 'node:fs/promises'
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
  type Pairing,
  type WorkingFileRead,
  type WorkingFileStatus,
} from '@teloa/protocol/node'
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

async function readPiece(workspace: NodeWorkspace, query: WorkingFileQuery): Promise<Piece> {
  const path = await workspace.resolvePath(query.path)
  if (query.exactPath && path !== query.path) throw new FileProblem('working_file_changed')
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NONBLOCK | (query.exactPath ? constants.O_NOFOLLOW : 0),
  )
  try {
    const stat = await handle.stat({ bigint: true })
    if (!stat.isFile() || stat.size > BigInt(Number.MAX_SAFE_INTEGER))
      throw new FileProblem('working_file_unavailable')
    const version = stamp(stat),
      total = Number(stat.size)
    if (query.version && query.version !== version) throw new FileProblem('working_file_changed')
    if (query.offset > total) throw new FileProblem('file_range_invalid')
    const bytes = Buffer.alloc(Math.min(total - query.offset, query.limit))
    let received = 0
    while (received < bytes.length) {
      const { bytesRead } = await handle.read(
        bytes,
        received,
        bytes.length - received,
        query.offset + received,
      )
      if (!bytesRead) throw new FileProblem('working_file_changed')
      received += bytesRead
    }
    const current = await workspace.resolvePath(query.path).catch(() => null)
    if (
      current !== path ||
      stamp(await handle.stat({ bigint: true })) !== version ||
      stamp(await pathStat(path, { bigint: true })) !== version
    )
      throw new FileProblem('working_file_changed')
    return {
      bytes,
      info: {
        path,
        version,
        bytes: total,
        offset: query.offset,
        length: bytes.length,
        digest: sha256(bytes),
      },
    }
  } finally {
    await handle.close()
  }
}

export class NodeWorkingFiles {
  private readonly pending = new Map<
    string,
    { socket: WebSocket; piece: Piece; expires: number; timer: NodeJS.Timeout }
  >()
  private active = 0
  constructor(
    private readonly workspace: NodeWorkspace,
    private readonly pairing: Pairing,
    private readonly key: KeyObject,
  ) {}
  private discard(id: string) {
    const item = this.pending.get(id)
    if (item) {
      clearTimeout(item.timer)
      this.pending.delete(id)
    }
  }
  detach(socket: WebSocket) {
    for (const [id, item] of this.pending) if (item.socket === socket) this.discard(id)
  }
  async serve(socket: WebSocket, origin: URL | undefined, command: WorkingFileRead) {
    const path = workingFilePath(command.id),
      now = Date.now()
    if (
      command.expires < now ||
      command.expires > now + 60000 ||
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
    if (this.active + this.pending.size >= 8) {
      status('file_read_busy')
      return
    }
    this.active++
    try {
      const piece = await readPiece(this.workspace, command.query)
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
      this.active--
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
