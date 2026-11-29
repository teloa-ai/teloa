import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { privateStateDirectory } from './private-directory.ts'
import { ExecutorError } from './protocol.ts'

export const maxTarballBytes = 32 * 1024 * 1024
const unavailable = () => new ExecutorError('executor/application-package-unavailable')
export type ApplicationArchiveReader = (
  url: URL,
  integrity: string,
  maxBytes: number,
  signal: AbortSignal,
) => Promise<Uint8Array>

async function readPackageFile(path: string, limit: number, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || !stat.size || stat.size > limit) throw unavailable()
    const bytes = Buffer.alloc(stat.size + 1)
    let size = 0
    while (size < bytes.length) {
      signal?.throwIfAborted()
      const { bytesRead } = await file.read(bytes, size, bytes.length - size, null)
      if (!bytesRead) break
      size += bytesRead
    }
    if (size !== stat.size) throw unavailable()
    return bytes.subarray(0, size)
  } finally {
    await file.close()
  }
}

/** Stage opaque bytes. The approved lock determines which of the staged packages a call can use. */
export async function stageApplicationPackage(
  directory: string,
  source: string | AsyncIterable<Uint8Array>,
) {
  privateStateDirectory(directory, true)
  const archives = join(directory, 'application-packages')
  privateStateDirectory(archives, true)
  const chunks =
    typeof source === 'string' ? [await readPackageFile(source, maxTarballBytes)] : source
  const hash = createHash('sha512')
  let bytes = 0
  const temporary = join(archives, randomUUID() + '.tmp')
  const file = await open(temporary, 'wx', 0o600)
  try {
    try {
      for await (const chunk of chunks) {
        bytes += chunk.byteLength
        if (bytes > maxTarballBytes) throw unavailable()
        hash.update(chunk)
        await file.writeFile(chunk)
      }
      if (!bytes) throw unavailable()
    } finally {
      await file.close()
    }
    const digest = hash.digest()
    await rename(temporary, join(archives, digest.toString('hex') + '.tgz'))
    return { integrity: 'sha512-' + digest.toString('base64'), bytes }
  } finally {
    await rm(temporary, { force: true })
  }
}

export function preparedApplicationArchives(directory: string): ApplicationArchiveReader {
  const archives = join(directory, 'application-packages')
  return async (_url, integrity, limit, signal) => {
    const digest = Buffer.from(integrity.slice('sha512-'.length), 'base64')
    if (digest.length !== 64 || integrity !== 'sha512-' + digest.toString('base64'))
      throw unavailable()
    try {
      privateStateDirectory(directory, false)
      privateStateDirectory(archives, false)
      return await readPackageFile(join(archives, digest.toString('hex') + '.tgz'), limit, signal)
    } catch {
      signal.throwIfAborted()
      throw unavailable()
    }
  }
}
