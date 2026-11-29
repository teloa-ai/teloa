import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  maxTarballBytes,
  stageApplicationPackage,
} from '../../../packages/teloa/tool-executor/lib/application-archives.js'

test('preparing the same binary archive by path and by stdin publishes one private copy', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'teloa-package-'))
  t.after(() => rm(state, { recursive: true, force: true }))
  const cli = fileURLToPath(
    new URL('../../../packages/teloa/tool-executor/lib/server.js', import.meta.url),
  )
  const archive = Buffer.from([0, 31, 139, 255, 10, 0])
  const file = join(state, 'example.tgz')
  await writeFile(file, archive)
  const digest = createHash('sha512').update(archive).digest()
  for (const source of [file, '-', '-']) {
    const receipt = execFileSync(
      process.execPath,
      [cli, 'prepare-package', '--state', state, '--file', source],
      { input: source === '-' ? archive : undefined },
    )
    assert.deepEqual(JSON.parse(receipt), {
      integrity: 'sha512-' + digest.toString('base64'),
      bytes: archive.length,
    })
  }
  const store = join(state, 'application-packages')
  const name = digest.toString('hex') + '.tgz'
  assert.deepEqual(await readdir(store), [name])
  assert.deepEqual(await readFile(join(store, name)), archive)
  assert.equal((await stat(join(store, name))).mode & 0o777, 0o600)
})

test('empty, interrupted and oversized transfers leave the complete limit-sized archive intact', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'teloa-package-'))
  t.after(() => rm(state, { recursive: true, force: true }))
  const chunk = Buffer.alloc(1024 * 1024, 154)
  async function* archive(extra = false) {
    for (let bytes = 0; bytes < maxTarballBytes; bytes += chunk.length) yield chunk
    if (extra) yield Buffer.from([1])
  }
  const expected = createHash('sha512')
  for await (const bytes of archive()) expected.update(bytes)
  const digest = expected.digest()
  assert.deepEqual(await stageApplicationPackage(state, archive()), {
    bytes: maxTarballBytes,
    integrity: 'sha512-' + digest.toString('base64'),
  })
  async function* interrupted() {
    yield chunk
    throw Error('interrupted transfer')
  }
  await assert.rejects(stageApplicationPackage(state, interrupted()), /interrupted transfer/)
  await assert.rejects(stageApplicationPackage(state, Readable.from([])), {
    code: 'executor/application-package-unavailable',
  })
  await assert.rejects(stageApplicationPackage(state, archive(true)), {
    code: 'executor/application-package-unavailable',
  })
  const store = join(state, 'application-packages')
  const name = digest.toString('hex') + '.tgz'
  assert.deepEqual(await readdir(store), [name])
  assert.equal((await stat(join(store, name))).size, maxTarballBytes)
})
