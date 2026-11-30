import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { selectFiles } from '../check-quality.mjs'
import { checkRuntimeDependencies } from '../architecture/workspace.mjs'

const project = fileURLToPath(new URL('../../', import.meta.url))
const runner = join(project, 'scripts/check-quality.mjs')

function fixture(t, files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'teloa-quality-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (name, text) => {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  const commit = () => {
    git('add', '.')
    git(
      '-c',
      'user.name=Quality test',
      '-c',
      'user.email=quality@example.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      'fixture',
    )
    return git('rev-parse', 'HEAD')
  }
  for (const name of [
    '.gitignore',
    '.prettierignore',
    '.prettierrc.json',
    'eslint.config.mjs',
    'scripts/architecture/workspace.mjs',
    'scripts/architecture/import-boundaries.mjs',
  ]) {
    write(name, readFileSync(join(project, name), 'utf8'))
  }
  for (const [name, text] of Object.entries(files)) write(name, text)
  symlinkSync(join(project, 'node_modules'), join(root, 'node_modules'), 'junction')
  git('init', '-q')
  const base = commit()
  const run = (...args) =>
    spawnSync(process.execPath, [runner, ...args], {
      cwd: root,
      encoding: 'utf8',
    })
  return { root, write, git, commit, base, run }
}

test('selects staged, unstaged, renamed, type-changed and untracked files without excluded paths', (t) => {
  const repo = fixture(t, {
    'staged.js': 'old',
    'working.js': 'old',
    'remove.js': 'old',
    'old.js': 'old',
  })
  symlinkSync('working.js', join(repo.root, 'converted.js'))
  repo.commit()
  rmSync(join(repo.root, 'converted.js'))
  repo.write('converted.js', 'now a regular file')
  repo.write('staged.js', 'staged')
  repo.git('add', 'staged.js')
  repo.write('working.js', 'working')
  repo.git('mv', 'old.js', 'renamed.js')
  rmSync(join(repo.root, 'remove.js'))
  repo.write('new 空格.ts', 'new')
  repo.write('.runtime/ignored.js', 'ignored')
  symlinkSync(join(repo.root, 'working.js'), join(repo.root, 'link.js'))
  assert.deepEqual(selectFiles({ cwd: repo.root }).files, [
    'converted.js',
    'new 空格.ts',
    'renamed.js',
    'staged.js',
    'working.js',
  ])
})

test('explicit base includes committed and local changes, and invalid bases fail', (t) => {
  const repo = fixture(t)
  repo.write('committed.js', 'export const value = 1\n')
  repo.commit()
  repo.write('local.js', 'export const value = 2\n')
  assert.deepEqual(selectFiles({ cwd: repo.root, base: repo.base }).files, [
    'committed.js',
    'local.js',
  ])
  for (const base of ['missing-quality-ref', '']) {
    assert.notEqual(repo.run('--base', base).status, 0)
  }
  assert.notEqual(repo.run('--base', repo.base, '--all').status, 0)
})

test('clean incremental check skips legacy files while explicit full audit reports them', (t) => {
  const repo = fixture(t, { 'legacy.js': 'const unused=1;\n' })
  const incremental = repo.run()
  assert.equal(incremental.status, 0, incremental.stderr)
  assert.match(incremental.stdout, /no changed files; skipped/)
  assert.notEqual(repo.run('--all').status, 0)
})

test('formatting errors fail without rewriting the file', (t) => {
  const repo = fixture(t)
  const source = 'export const value={answer:42};\n'
  repo.write('format.js', source)
  const result = repo.run()
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /format\.js/)
  assert.equal(readFileSync(join(repo.root, 'format.js'), 'utf8'), source)
})

test('ESLint rejects JavaScript and TypeScript errors even when formatting is correct', (t) => {
  const repo = fixture(t)
  repo.write('unused.js', 'const unused = 1\n')
  repo.write('unsafe.ts', 'export const value: any = 1\n')
  const result = repo.run()
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stdout, /no-unused-vars/)
  assert.match(result.stdout, /no-explicit-any/)
})

test('valid JavaScript and TypeScript pass; frozen README and fixtures are excluded', (t) => {
  const repo = fixture(t)
  repo.write('-new 空格.ts', 'export const answer: number = 42\n')
  repo.write('good.js', 'export const answer = 42\n')
  repo.write('good.ts', 'export const answer: number = 42\n')
  repo.write('README.md', '#  Unformatted\n')
  repo.write('tests/fixtures/invalid.js', 'not valid javascript {{{')
  const result = repo.run()
  assert.equal(result.status, 0, result.stdout + result.stderr)
})

test('Node globals are available to scripts but not browser JavaScript', (t) => {
  const repo = fixture(t)
  repo.write('scripts/server.js', 'console.log(process.pid)\n')
  assert.equal(repo.run().status, 0)
  repo.write('packages/client/ui-workbench/src/client/browser.js', 'console.log(process.pid)\n')
  const result = repo.run()
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stdout, /no-undef/)
})

test('workspace boundaries check resolved aliases, public services, load forms and runtime dependencies', (t) => {
  const manifest = (name, extra = {}) =>
    JSON.stringify({ name, type: 'module', exports: './src/index.ts', ...extra }, null, 2) + '\n'
  const repos = 'packages/teloa/'
  const repo = fixture(t, {
    'config/dsh-package-versions.json': JSON.stringify({ versions: {} }),
    'packages/old/package.json': manifest('@teloa/old'),
    'packages/old/src/index.ts': 'export type Old = string\n',
    [repos + 'protocol/package.json']: manifest('@teloa/protocol'),
    [repos + 'protocol/src/index.ts']: 'export type Message = string\n',
    [repos + 'sdk/package.json']: manifest('@teloa/sdk', {
      exports: { '.': './index.mjs', './contract': './contract.mjs' },
    }),
    [repos + 'sdk/index.mjs']: 'export class TeloaClient {}\n',
    [repos + 'sdk/contract.mjs']: "export const version = '1'\n",
    [repos + 'node-dsh-adapter/package.json']: manifest('@teloa/node-dsh-adapter'),
    [repos + 'node-dsh-adapter/src/index.ts']: 'export const adapter = true\n',
    [repos + 'node/package.json']: manifest('@teloa/node'),
    [repos + 'platform/package.json']: manifest('@teloa/platform'),
    [repos + 'platform/src/index.ts']: 'export const host = true\n',
    [repos + 'platform/src/domains/identity/index.ts']: 'export const authorized = true\n',
    [repos + 'platform/src/domains/identity/private.ts']: 'export const secret = true\n',
    [repos + 'workbench/package.json']: manifest('@teloa/workbench'),
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        moduleResolution: 'bundler',
        module: 'ESNext',
        paths: {
          '@teloa/protocol': ['./packages/teloa/protocol/src/index.ts'],
          '@teloa/sdk/contract': ['./packages/teloa/sdk/contract.mjs'],
          '#sdk-client': ['./packages/teloa/sdk/index.mjs'],
          '@teloa/node-dsh-adapter': ['./packages/teloa/node-dsh-adapter/src/index.ts'],
          '#old': ['./packages/old/src/index.ts'],
        },
      },
    }),
  })
  repo.write(repos + 'workbench/src/client.ts', "export type { Message } from '@teloa/protocol'\n")
  repo.write(repos + 'node/src/runtime.ts', "export { adapter } from '@teloa/node-dsh-adapter'\n")
  repo.write(repos + 'platform/src/external.ts', "export { version } from '@teloa/sdk/contract'\n")
  repo.write(
    repos + 'platform/src/domains/tasks/authorize.ts',
    "export { authorized } from '../identity/index.ts'\n",
  )
  const good = repo.run()
  assert.equal(good.status, 0, good.stdout + good.stderr)
  repo.commit()
  const samples = {
    'workbench/src/old-by-name.ts': "export * from '@teloa/old/private'\n",
    'platform/src/old-by-path.ts': "export * from '../../../old/src/index.ts'\n",
    'workbench/src/old-type.ts': "export type Value = import('#old').Old\n",
    'platform/src/old-dynamic.ts': "export const load = () => import('#old')\n",
    'node/src/old.cjs': "module.exports = require('@teloa/old')\n",
    'platform/src/domains/tasks/private.ts': "export { secret } from '../identity/private.ts'\n",
    'protocol/src/reverse.ts': "export type { Host } from '@teloa/platform'\n",
    'platform/src/engine.ts': "export type { Context } from '@deepseek-ai/cordis'\n",
    'workbench/src/context.ts': "export * from 'dsh-context'\n",
    'platform/src/installed-engine.ts':
      "export * from '../node_modules/@deepseek-ai/dsh/lib/index.js'\n",
    'platform/src/adapter.ts': "export * from '@teloa/node-dsh-adapter'\n",
    'platform/src/caller-client.ts': "export { TeloaClient } from '@teloa/sdk'\n",
    'platform/src/aliased-client.ts': "export { TeloaClient } from '#sdk-client'\n",
  }
  for (const [file, code] of Object.entries(samples)) repo.write(repos + file, code)
  const bad = repo.run()
  assert.notEqual(bad.status, 0)
  for (const file of Object.keys(samples))
    assert.ok(bad.stdout.includes(file), file + '\n' + bad.stdout)
  assert.equal(
    (bad.stdout.match(/teloa\/import-boundaries/g) ?? []).length,
    Object.keys(samples).length,
  )

  const local = spawnSync(
    process.execPath,
    [
      join(project, 'node_modules/eslint/bin/eslint.js'),
      'src/domains/tasks/private.ts',
      'src/index.ts',
    ],
    { cwd: join(repo.root, repos, 'platform'), encoding: 'utf8' },
  )
  assert.equal(local.status, 1, local.stderr)
  assert.match(local.stdout, /使用领域公开入口/)
  assert.equal((local.stdout.match(/teloa\/import-boundaries/g) ?? []).length, 1)

  // An npm alias inside a third-party dependency must not smuggle an engine into the server.
  repo.write(
    repos + 'platform/package.json',
    manifest('@teloa/platform', { dependencies: { transport: '1.0.0' } }),
  )
  repo.write(
    repos + 'platform/node_modules/transport/package.json',
    manifest('transport', {
      dependencies: { runtime: 'npm:@deepseek-ai/dsh@1.0.0', events: '3.3.0' },
    }),
  )
  repo.write(
    repos + 'platform/node_modules/transport/node_modules/events/package.json',
    manifest('events'),
  )
  repo.write(
    repos + 'platform/node_modules/transport/node_modules/runtime/package.json',
    manifest('@deepseek-ai/dsh'),
  )
  const indirect = repo.run()
  assert.notEqual(indirect.status, 0)
  assert.match(indirect.stderr, /platform → transport → runtime/)
  assert.doesNotMatch(indirect.stderr, /transport → events/)
})

test('checks the installed DSH version reached through the Node adapter', (t) => {
  const adapter = 'packages/teloa/node-dsh-adapter/'
  const transport = adapter + 'node_modules/transport/'
  const installed = transport + 'node_modules/runtime/package.json'
  const repo = fixture(t, {
    'config/dsh-package-versions.json': JSON.stringify({
      versions: { '@deepseek-ai/dsh': '1.0.0' },
    }),
    [adapter + 'package.json']: JSON.stringify({
      name: '@teloa/node-dsh-adapter',
      dependencies: { transport: '1.0.0' },
    }),
    [transport + 'package.json']: JSON.stringify({
      name: 'transport',
      dependencies: { runtime: 'npm:@deepseek-ai/dsh@1.0.0' },
    }),
    [installed]: JSON.stringify({ name: '@deepseek-ai/dsh', version: '1.0.0' }),
  })
  assert.deepEqual(checkRuntimeDependencies(repo.root), [])
  repo.write(installed, JSON.stringify({ name: '@deepseek-ai/dsh', version: '1.1.0' }))
  const [mismatch] = checkRuntimeDependencies(repo.root)
  assert.match(mismatch, /node-dsh-adapter → transport → runtime.*1\.0\.0.*1\.1\.0/u)
})
