import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

const exec = promisify(execFile)
test('the community suite discovers new files once across shards and keeps packaged installations together', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'teloa-community-suite-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = join(root, 'tests', 'community')
  await mkdir(directory, { recursive: true })
  const runner = join(directory, 'run-suite.mjs')
  await copyFile(new URL('../../tests/community/run-suite.mjs', import.meta.url), runner)
  for (const name of [
    'memory',
    'archive',
    'newly-added',
    'native-installation',
    'personal-node-compose',
  ]) {
    await writeFile(
      join(directory, name + '.test.mjs'),
      "import {test} from 'node:test'\ntest(" + JSON.stringify(name) + ',()=>{})',
    )
  }
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  const names = async (...args) => {
    const { stdout } = await exec(process.execPath, [runner, ...args], { cwd: root, env })
    return [...stdout.matchAll(/^ok \d+ - ([\w-]+)$/gm)].map((match) => match[1])
  }
  const [one, two, release] = await Promise.all([
    names('--shard=1/2'),
    names('--shard=2/2'),
    names('--installers'),
  ])
  assert.ok(one.length && two.length)
  assert.deepEqual([...one, ...two].sort(), ['archive', 'memory', 'newly-added'])
  assert.deepEqual(release.sort(), ['native-installation', 'personal-node-compose'])
  const unpacked = join(root, 'extracted source')
  await mkdir(unpacked)
  await writeFile(join(unpacked, 'release-manifest.json'), '{}')
  await writeFile(
    join(directory, 'native-installation.test.mjs'),
    "import {test} from 'node:test'\nimport {readFileSync} from 'node:fs'\ntest('unpacked',()=>JSON.parse(readFileSync('release-manifest.json')))",
  )
  assert.deepEqual((await names('--installers', '--release-dir', unpacked)).sort(), [
    'personal-node-compose',
    'unpacked',
  ])
  await assert.rejects(names('--release-dir', unpacked), /requires --installers/)
  await writeFile(
    join(directory, 'newly-added.test.mjs'),
    "import {test} from 'node:test'\ntest('broken',()=>{throw Error('changed behavior')})",
  )
  await assert.rejects(
    exec(process.execPath, [runner], { cwd: root, env }),
    (error) => error.code === 1 && error.stdout.includes('not ok'),
  )
})
