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
export async function stageApplicationPackage(directory: string, source: string) {
  privateStateDirectory(directory, true)
  const archives = join(directory, 'application-packages')
  privateStateDirectory(archives, true)
  const content = await readPackageFile(source, maxTarballBytes)
  const digest = createHash('sha512').update(content).digest()
  const temporary = join(archives, randomUUID() + '.tmp')
  const file = await open(temporary, 'wx', 0o600)
  try {
    try {
      await file.writeFile(content)
    } finally {
      await file.close()
    }
    await rename(temporary, join(archives, digest.toString('hex') + '.tgz'))
  } finally {
    await rm(temporary, { force: true })
  }
  return { integrity: 'sha512-' + digest.toString('base64'), bytes: content.length }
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
