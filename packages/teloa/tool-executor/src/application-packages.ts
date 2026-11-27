import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { ManagedApplicationProgram } from '@teloa/protocol'
import { readApplicationLock } from '@teloa/protocol/node'
import { ExecutorError, type ProgramFile } from './protocol.ts'
import { maxTarballBytes, type ApplicationArchiveReader } from './application-archives.ts'
export type { ApplicationArchiveReader } from './application-archives.ts'

const installer = readFileSync(new URL('./container/application-install.mjs', import.meta.url))
const aggregateLimit = 64 * 1024 * 1024
const failed = () => new ExecutorError('executor/application-package-unavailable')

export async function prepareApplicationPackages(
  program: ManagedApplicationProgram,
  lock: Uint8Array,
  current: () => Promise<void>,
  signal: AbortSignal,
  archive?: ApplicationArchiveReader,
) {
  const entries = readApplicationLock(lock, program)
  if (!archive) throw failed()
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
