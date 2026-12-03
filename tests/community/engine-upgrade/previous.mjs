import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Rebuild the last shipped adapter with its own manifests and lock, including packages retired in rc.5.
const previous = '516312dcfa5d255466a1f75e7345b9925ce955df'
const project = fileURLToPath(new URL('../../../', import.meta.url))
const target = mkdtempSync(join(tmpdir(), 'teloa-previous-engine-'))
const paths = [
  'package.json',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
  'tsconfig.base.json',
  'packages/teloa/protocol',
  'packages/teloa/node-dsh-adapter',
  'packages/teloa/workbench/patches',
]
const archive = execFileSync('git', ['-C', project, 'archive', previous, '--', ...paths], {
  maxBuffer: 32 * 1024 * 1024,
})
execFileSync('tar', ['-x', '-C', target], { input: archive })
const run = (args) => execFileSync('pnpm', args, { cwd: target, stdio: ['ignore', 2, 2] })
run(['install', '--frozen-lockfile', '--registry=https://registry.npmjs.org'])
run(['--filter', '@teloa/node-dsh-adapter...', 'build'])
console.log(join(target, 'packages/teloa/node-dsh-adapter/lib/index.js'))
