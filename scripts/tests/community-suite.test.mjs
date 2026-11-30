import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { parse } from 'yaml'

const exec = promisify(execFile)

test('the original comparison jobs use one frozen checkout while community jobs test current source', async () => {
  const workflow = parse(
    await readFile(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'),
  )
  const steps = workflow.jobs.tests.steps
  const reference = '${{ runner.temp }}/teloa-migration-reference'
  const current = steps.find((step) => step.run?.includes('git sparse-checkout set'))
  assert.match(current?.run ?? '', /'\/packages\/teloa\/'/u)
  assert.equal(current?.if, undefined)
  const prepare = steps.find((step) => step.run?.includes('git worktree add --detach'))
  assert.ok(steps.indexOf(current) < steps.indexOf(prepare))
  assert.match(prepare?.run ?? '', /revision=[a-f0-9]{40}\n/u)
  assert.match(prepare?.run ?? '', /git -C "\$reference" rev-parse HEAD/u)
  const install = steps.find(
    (step) => step.name === 'Install the original migration test dependencies',
  )
  assert.equal(install?.if, prepare?.if)
  assert.equal(install?.['working-directory'], reference)
  const quality = steps.find((step) => step.run?.includes('pnpm check:quality --base'))
  assert.match(quality?.run ?? '', /^pnpm build\n/u)
  assert.equal(quality?.['working-directory'], undefined)
  for (const command of [
    'pnpm build',
    'pnpm build:legacy',
    'pnpm check:client',
    'pnpm check:dsh',
    'pnpm typecheck:legacy',
    'pnpm test:contract:legacy',
    'pnpm setup:dsh',
    'pnpm test:references',
    'pnpm test:extensions',
    'pnpm test:runtime-packages',
    'pnpm test:native',
    'pnpm test:work',
  ]) {
    assert.equal(
      steps.find((step) => step.run === command)?.['working-directory'],
      reference,
      command,
    )
  }
  const bindings = steps.find((step) => step.run?.includes('packages/client/ui-workbench/tests/'))
  assert.equal(bindings?.['working-directory'], reference)
  const originalRepository = steps.find(
    (step) => step.name === 'Run the original repository checks',
  )
  assert.equal(originalRepository?.run, 'pnpm test:repo')
  assert.equal(originalRepository?.['working-directory'], reference)
  for (const command of ['pnpm test:repo', 'pnpm test:platform', 'pnpm test:node-protocol']) {
    const step = steps.find((item) => item.run === command && item !== originalRepository)
    assert.ok(step, command)
    assert.equal(step['working-directory'], undefined, command)
  }
})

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
  await writeFile(join(directory, '._memory.test.mjs'), Buffer.from([0, 5, 22, 7, 0]))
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
