import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { filePartBytes, sha256, type FileRef } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'

async function persistDir(dir: string) {
  if (process.platform === 'win32') return
  const handle = await open(dir, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/** Paths are formed only from platform-validated UUIDs and integer part numbers. Display names never become paths. */
export class ContentFiles {
  readonly root: string | undefined
  constructor(root?: string) {
    this.root = root
  }
  scoped(name: 'source-pages') {
    return new ContentFiles(this.root ? join(this.root, 'staging', name) : undefined)
  }
  private async directory(id: string) {
    if (!this.root) throw new HttpError(503, 'content_storage_unavailable')
    const dir = join(this.root, id)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    return dir
  }
  async writePart(file: FileRef, number: number, bytes: Buffer) {
    const dir = await this.directory(file.id),
      temporary = join(dir, randomUUID() + '.tmp')
    try {
      const out = await open(temporary, 'wx', 0o600)
      try {
        await out.writeFile(bytes)
        await out.sync()
      } finally {
        await out.close()
      }
      await rename(temporary, join(dir, 'part-' + number))
      await persistDir(dir)
    } finally {
      await rm(temporary, { force: true })
    }
  }
  async assemble(file: FileRef, parts: { number: number; digest: string; bytes: number }[]) {
    const dir = await this.directory(file.id),
      temporary = join(dir, randomUUID() + '.tmp')
    const hash = createHash('sha256')
    let count = 0
    try {
      const out = await open(temporary, 'wx', 0o600)
      try {
        for (const part of parts) {
          const bytes = await readFile(join(dir, 'part-' + part.number))
          if (bytes.length !== part.bytes || sha256(bytes) !== part.digest)
            throw new HttpError(409, 'stored_chunk_damaged')
          count += bytes.length
          hash.update(bytes)
          await out.writeFile(bytes)
        }
        if (count !== file.bytes || hash.digest('hex') !== file.digest)
          throw new HttpError(422, 'whole_digest_mismatch')
        await out.sync()
      } finally {
        await out.close()
      }
      await rename(temporary, join(dir, 'content'))
      await persistDir(dir)
    } finally {
      await rm(temporary, { force: true })
    }
  }
  async publish(file: FileRef, bytes: Buffer) {
    const dir = await this.directory(file.id),
      tmp = join(dir, randomUUID() + '.tmp')
    try {
      const out = await open(tmp, 'wx', 0o600)
      try {
        await out.writeFile(bytes)
        await out.sync()
      } finally {
        await out.close()
      }
      await rename(tmp, join(dir, 'content'))
      await persistDir(dir)
    } finally {
      await rm(tmp, { force: true })
    }
  }
  async part(file: FileRef & { prefix?: Buffer }, number: number) {
    const offset = number * filePartBytes
    const prefixBytes = file.prefix?.length ?? 0
    const size = Math.min(filePartBytes, prefixBytes + file.bytes - offset)
    if (!Number.isSafeInteger(number) || number < 0 || size <= 0)
      throw new HttpError(416, 'chunk_out_of_range')
    const out = Buffer.alloc(size)
    let n =
      offset < prefixBytes
        ? file.prefix!.copy(out, 0, offset, Math.min(prefixBytes, offset + size))
        : 0
    if (n === size) return out
    const fd = await open(join(await this.directory(file.id), 'content'), 'r')
    try {
      while (n < size) {
        const part = await fd.read(out, n, size - n, offset + n - prefixBytes)
        if (!part.bytesRead) throw new HttpError(409, 'content_missing')
        n += part.bytesRead
      }
      return out
    } finally {
      await fd.close()
    }
  }
  async read(file: FileRef) {
    const bytes = await readFile(join(await this.directory(file.id), 'content'))
    if (bytes.length !== file.bytes || sha256(bytes) !== file.digest)
      throw new HttpError(409, 'stored_digest_mismatch')
    return bytes
  }
  async duplicate(file: FileRef, destinationId: string) {
    const source = join(await this.directory(file.id), 'content')
    const dir = await this.directory(destinationId)
    const temporary = join(dir, randomUUID() + '.tmp')
    try {
      await copyFile(source, temporary)
      const out = await open(temporary, 'r+')
      try {
        await out.sync()
      } finally {
        await out.close()
      }
      await rename(temporary, join(dir, 'content'))
      await persistDir(dir)
      await this.verify({ ...file, id: destinationId })
    } finally {
      await rm(temporary, { force: true })
    }
  }
  async readVerifiedSlice(id: string, offset: number, length: number, digest: string) {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0)
      throw new HttpError(416, 'chunk_out_of_range')
    const fd = await open(join(await this.directory(id), 'content'), 'r').catch(() => {
      throw new HttpError(409, 'stored_content_missing')
    })
    try {
      if ((await fd.stat()).size < offset + length)
        throw new HttpError(409, 'stored_digest_mismatch')
      const bytes = Buffer.alloc(length)
      for (let at = 0; at < length;) {
        const { bytesRead } = await fd.read(bytes, at, length - at, offset + at)
        if (!bytesRead) throw new HttpError(409, 'stored_digest_mismatch')
        at += bytesRead
      }
      if (sha256(bytes) !== digest) throw new HttpError(409, 'stored_digest_mismatch')
      return bytes
    } finally {
      await fd.close()
    }
  }
  async stream(id: string) {
    return createReadStream(join(await this.directory(id), 'content'))
  }
  private async openVerified(file: FileRef) {
    const fd = await open(join(await this.directory(file.id), 'content'), 'r').catch(() => {
      throw new HttpError(409, 'stored_content_missing')
    })
    try {
      if ((await fd.stat()).size !== file.bytes) throw new HttpError(409, 'stored_digest_mismatch')
      const hash = createHash('sha256')
      const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, file.bytes))
      for (let offset = 0; offset < file.bytes;) {
        const { bytesRead } = await fd.read(
          buffer,
          0,
          Math.min(buffer.length, file.bytes - offset),
          offset,
        )
        if (!bytesRead) throw new HttpError(409, 'stored_digest_mismatch')
        hash.update(buffer.subarray(0, bytesRead))
        offset += bytesRead
      }
      if (hash.digest('hex') !== file.digest) throw new HttpError(409, 'stored_digest_mismatch')
      return fd
    } catch (error) {
      await fd.close()
      throw error
    }
  }
  async verify(file: FileRef) {
    const fd = await this.openVerified(file)
    await fd.close()
  }
  async verifiedStream(file: FileRef) {
    const fd = await this.openVerified(file)
    // Stream from the same file we verified, even if a concurrent publish replaces its path.
    return fd.createReadStream({ autoClose: true, start: 0 })
  }
  async discard(id: string) {
    if (this.root) await rm(join(this.root, id), { recursive: true, force: true })
  }
  async discardParts(id: string, numbers: number[]) {
    const dir = await this.directory(id)
    for (const number of numbers) await rm(join(dir, 'part-' + number), { force: true })
  }
}
