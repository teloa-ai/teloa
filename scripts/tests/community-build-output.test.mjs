import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pruneTypeScriptOutputs } from '../architecture/prune-community-output.mjs'

test('a successful community build removes retired TypeScript output and keeps other generated assets', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'teloa-compiled-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const dir of ['lib', 'src', 'outside']) await mkdir(join(root, dir))
  const config = join(root, 'tsconfig.build.json')
  await writeFile(
    config,
    JSON.stringify({
      compilerOptions: { rootDir: 'src', outDir: 'lib', declaration: true },
      include: ['src'],
    }),
  )
  await writeFile(join(root, 'src/live.ts'), 'export const live = true')
  await writeFile(join(root, 'outside/keep.js'), 'preserved')
  await mkdir(join(root, 'lib/moved'))
  await writeFile(join(root, 'lib/moved/old.js'), '')
  for (const name of [
    'live.js',
    'live.d.ts',
    'removed.js',
    'removed.d.ts',
    'removed.js.map',
    'workflow-bundle.cjs',
  ])
    await writeFile(join(root, 'lib', name), '')
  await symlink(
    join(root, 'outside'),
    join(root, 'lib/sibling'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )
  pruneTypeScriptOutputs(config)
  assert.deepEqual((await readdir(join(root, 'lib'))).sort(), [
    'live.d.ts',
    'live.js',
    'moved',
    'sibling',
    'workflow-bundle.cjs',
  ])
  assert.deepEqual(await readdir(join(root, 'lib/moved')), [])
  assert.deepEqual(await readdir(join(root, 'outside')), ['keep.js'])
  pruneTypeScriptOutputs(config)
})
