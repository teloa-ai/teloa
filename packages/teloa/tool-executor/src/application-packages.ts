import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { ManagedApplicationProgram } from '@teloa/protocol'
import { readApplicationLock } from '@teloa/protocol/node'
import { ExecutorError, type ProgramFile } from './protocol.ts'

const installer = readFileSync(new URL('./container/application-install.mjs', import.meta.url))
const aggregateLimit = 64 * 1024 * 1024
const maxTarballBytes = 32 * 1024 * 1024
const failed = () => new ExecutorError('executor/application-package-unavailable')

export type ApplicationArchiveReader = (
  url: URL,
  integrity: string,
  maxBytes: number,
  signal: AbortSignal,
) => Promise<Uint8Array>

/** Fetch a fixed tarball as opaque bytes. The package and npm only run inside the isolated container. */
const publicArchive: ApplicationArchiveReader = async (url, _integrity, limit, signal) => {
  if (url.origin !== 'https://registry.npmjs.org' || url.username || url.password) throw failed()
  const response = await fetch(url, { signal, redirect: 'error', credentials: 'omit' })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw failed()
  }
  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw failed()
      parts.push(value)
    }
  } finally {
    await reader.cancel()
  }
  return Buffer.concat(parts, size)
}

export async function prepareApplicationPackages(
  program: ManagedApplicationProgram,
  lock: Uint8Array,
  current: () => Promise<void>,
  signal: AbortSignal,
  archive: ApplicationArchiveReader = publicArchive,
) {
  const entries = readApplicationLock(lock, program)
  const root = {
    name: 'teloa-managed-application',
    version: '1.0.0',
    private: true,
    dependencies: { [program.package]: program.version },
  }
  const packages: Record<string, unknown> = { '': root }
  const files: ProgramFile[] = []
  const locations = new Map<string, string>()
  let total = 0
  if (entries.size > 4096) throw failed()
  for (const [location, pin] of entries) {
    let path = locations.get(pin.integrity)
    if (!path) {
      await current()
      signal.throwIfAborted()
      const limit = Math.min(maxTarballBytes, aggregateLimit - total)
      if (limit <= 0) throw failed()
      const bytes = await archive(new URL(pin.resolved), pin.integrity, limit, signal)
      signal.throwIfAborted()
      if (!bytes.byteLength || bytes.byteLength > limit) throw failed()
      const content = Buffer.from(bytes)
      if ('sha512-' + createHash('sha512').update(content).digest('base64') !== pin.integrity)
        throw failed()
      total += content.length
      path = 'tarballs/' + locations.size + '.tgz'
      locations.set(pin.integrity, path)
      files.push({ path, content })
    }
    packages[location] = { ...pin, resolved: 'file:/bundle/' + path }
  }
  await current()
  files.push(
    { path: 'application-install.mjs', content: installer },
    { path: 'package.json', content: Buffer.from(JSON.stringify(root)) },
    {
      path: 'package-lock.json',
      content: Buffer.from(
        JSON.stringify({
          name: root.name,
          version: root.version,
          lockfileVersion: 3,
          packages,
        }),
      ),
    },
  )
  return files
}
