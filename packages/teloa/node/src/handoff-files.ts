import { createHash, type KeyObject } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, extname } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { requestProof, sha256, type HandoffDownload } from '@teloa/protocol/node'

/** Only installed for this execution. Titles are untrusted display text, never local paths. */
export async function fetchHandoffFiles(
  origin: URL,
  key: KeyObject,
  execution: string,
  command: string,
  files: HandoffDownload[],
  signal: AbortSignal,
) {
  const dir = await mkdtemp(join(tmpdir(), 'teloa-handoff-'))
  const paths: { id: string; editionId: string; path: string; title: string }[] = []
  const close = () => rm(dir, { recursive: true, force: true })
  try {
    for (const [index, file] of files.entries()) {
      const route =
        '/node/turns/' + execution + '/handoff/' + file.editionId + '/' + file.kind + '/' + file.id
      const response = await fetch(new URL(route, origin), {
        signal,
        redirect: 'error',
        headers: { 'x-teloa-proof': requestProof(key, command, 'GET', route, sha256('')) },
      })
      if (!response.ok || !response.body) {
        await response.body?.cancel()
        throw Error('Shared file unavailable')
      }
      const hash = createHash('sha256'),
        suffix = extname(file.title).toLowerCase()
      const path = join(
        dir,
        String(index) + '-' + file.id + (/^\.[a-z0-9]{1,12}$/.test(suffix) ? suffix : ''),
      )
      let bytes = 0
      const measure = new Transform({
        transform(part: Buffer, _encoding, done) {
          bytes += part.length
          if (bytes > file.bytes) {
            done(Error('Shared file exceeds its receipt'))
            return
          }
          hash.update(part)
          done(null, part)
        },
      })
      await pipeline(
        Readable.from(response.body),
        measure,
        createWriteStream(path, { flags: 'wx', mode: 0o600 }),
        { signal },
      )
      if (bytes !== file.bytes || hash.digest('hex') !== file.digest)
        throw Error('Shared file receipt changed')
      paths.push({ id: file.id, editionId: file.editionId, path, title: file.title })
    }
    return { paths, close }
  } catch (e) {
    await close()
    throw e
  }
}
