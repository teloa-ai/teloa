import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { selectFiles } from '../check-quality.mjs'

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
  for (const name of ['.gitignore', '.prettierignore', '.prettierrc.json', 'eslint.config.mjs']) {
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
