import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { checkRuntimeDependencies } from './architecture/workspace.mjs'

const require = createRequire(import.meta.url)

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(result.stderr.trim() || 'Git command failed')
  return result.stdout
}

export function selectFiles({ cwd = process.cwd(), base, all = false } = {}) {
  if (base !== undefined && all) throw new Error('Use either --base or --all, not both')
  if (base !== undefined && !base.trim()) throw new Error('--base must name a Git commit')
  const root = git(cwd, ['rev-parse', '--show-toplevel']).trim()
  const names = (...args) => git(root, args).split('\0').filter(Boolean)
  let files
  if (all) {
    files = names('ls-files', '-z', '--cached', '--others', '--exclude-standard')
  } else {
    files = [
      ...names('diff', '--name-only', '-z', '--diff-filter=ACMRT', '--'),
      ...names('diff', '--cached', '--name-only', '-z', '--diff-filter=ACMRT', '--'),
      ...names('ls-files', '-z', '--others', '--exclude-standard'),
    ]
    if (base !== undefined) {
      const commit = git(root, [
        'rev-parse',
        '--verify',
        '--end-of-options',
        `${base}^{commit}`,
      ]).trim()
      const ancestor = git(root, ['merge-base', commit, 'HEAD']).trim()
      files.push(
        ...names('diff', '--name-only', '-z', '--diff-filter=ACMRT', `${ancestor}..HEAD`, '--'),
      )
    }
  }
  // Read the current worktree; deleted paths and symlinks must not become tool inputs.
  files = [...new Set(files)].filter((file) => {
    try {
      return lstatSync(resolve(root, file)).isFile()
    } catch (error) {
      if (error.code === 'ENOENT') return false
      throw error
    }
  })
  return { root, files: files.sort() }
}

function runTool(root, name, args, files) {
  if (!files.length) return 0
  const manifestPath = require.resolve(`${name}/package.json`)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const bin = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin[name]
  const cli = resolve(dirname(manifestPath), bin)
  let status = 0
  // Bound argument size; passing explicit paths also handles spaces and leading dashes.
  for (let offset = 0; offset < files.length; offset += 100) {
    const batch = files.slice(offset, offset + 100).map((file) => `./${file}`)
    const result = spawnSync(process.execPath, [cli, ...args, ...batch], {
      cwd: root,
      stdio: 'inherit',
    })
    if (result.error) throw result.error
    status = Math.max(status, result.status ?? 1)
  }
  return status
}

export function checkQuality(options = {}) {
  const { root, files } = selectFiles(options)
  const hasNewPackages = existsSync(resolve(root, 'packages/teloa'))
  const packageErrors = hasNewPackages ? checkRuntimeDependencies(root) : []
  for (const error of packageErrors) console.error(error)
  // Dependency metadata and resolution options can invalidate untouched imports.
  const changedStructure = (file) =>
    /(^|\/)(package\.json|pnpm-(lock|workspace)\.yaml|tsconfig[^/]*\.json|eslint\.config\.mjs)$/.test(
      file,
    ) || file.startsWith('scripts/architecture/')
  const removed = hasNewPackages
    ? [
        ...git(root, [
          'diff',
          '--no-renames',
          '--name-only',
          '-z',
          '--diff-filter=D',
          'HEAD',
        ]).split('\0'),
        ...(options.base
          ? git(root, [
              'diff',
              '--no-renames',
              '--name-only',
              '-z',
              '--diff-filter=D',
              options.base + '...HEAD',
            ]).split('\0')
          : []),
      ]
    : []
  const lintAllNew = hasNewPackages && [...files, ...removed].some(changedStructure)
  if (!files.length && !lintAllNew && !packageErrors.length) {
    console.log('Quality check: no changed files; skipped.')
    return 0
  }
  console.log(`Quality check: ${files.length} selected files (${options.all ? 'all' : 'changed'}).`)
  const format = runTool(root, 'prettier', ['--check', '--ignore-unknown'], files)
  const scripts = files.filter((file) => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file))
  const inputs = lintAllNew
    ? [...scripts.filter((file) => !file.startsWith('packages/teloa/')), 'packages/teloa']
    : scripts
  const lint = runTool(root, 'eslint', ['--max-warnings', '0', '--no-warn-ignored'], inputs)
  return Math.max(format, lint, packageErrors.length ? 1 : 0)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({
      options: { base: { type: 'string' }, all: { type: 'boolean' } },
    })
    process.exitCode = checkQuality(values)
  } catch (error) {
    console.error(`Quality check failed: ${error.message}`)
    process.exitCode = 1
  }
}
