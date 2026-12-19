import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath, lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { resolveLayout } from '../src/layout.ts'
import { prepareSubmissionMaintenanceInspector } from '../src/maintenance-submission.ts'

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

test('停止日志从正式发行副本加载 Solaris 内部包；不修改原 npm 目录或安装状态', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'teloa-maintenance-module-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'npm')
  const layout = await resolveLayout({ home: join(root, 'home'), version: '0.2.13' })
  const files = {
    'package.json': JSON.stringify({ name: '@teloa/cli', version: '0.2.13', type: 'module', dependencies: {} }),
    'packages/contract/package.json': JSON.stringify({
      name: '@teloa/contract',
      type: 'module',
      exports: './lib/index.js',
    }),
    'packages/contract/lib/index.js': 'export const scope="fixture-module-resolution"',
    'packages/harness-solaris/package.json': JSON.stringify({
      name: '@teloa/harness-solaris',
      type: 'module',
    }),
    'packages/harness-solaris/lib/maintenance/inspection.js':
      'import {scope} from "@teloa/contract";export async function readStoppedSubmissionSnapshot(){return {scope}}',
  }
  for (const [path, body] of Object.entries(files)) {
    await mkdir(dirname(join(source, path)), { recursive: true })
    await writeFile(join(source, path), body)
  }
  const manifest = JSON.stringify({
    schema: 'teloa.release/v1',
    version: '0.2.13',
    solarisVersion: '1.5.0',
    dataVersion: 3,
    compatibleDataVersions: [3],
    files: Object.entries(files).map(([path, body]) => ({ path, sha256: hash(body) })),
  })
  await writeFile(join(source, 'release-manifest.json'), manifest)
  await assert.rejects(
    import(pathToFileURL(join(source, 'packages/harness-solaris/lib/maintenance/inspection.js')).href),
    /Cannot find package '@teloa\/contract'/,
  )
  const inspect = await prepareSubmissionMaintenanceInspector(source, layout)
  assert.deepEqual(
    await inspect({
      dshHome: layout.dshHome,
      expectedCwd: layout.workspaceRoot,
      run: { sessionId: 'fixture', agentPresetId: 'fixture' },
    }),
    { scope: 'fixture-module-resolution' },
  )
  assert.equal(await readFile(join(source, 'release-manifest.json'), 'utf8'), manifest)
  await assert.rejects(lstat(join(source, 'node_modules')), /ENOENT/)
  await assert.rejects(lstat(join(layout.instanceRoot, 'state.json')), /ENOENT/)
  assert.equal(
    await realpath(join(layout.releaseRoot, 'node_modules/@teloa/contract')),
    join(layout.releaseRoot, 'packages/contract'),
  )
})
