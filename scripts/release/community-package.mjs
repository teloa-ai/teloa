import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { parse, stringify } from 'yaml'
import { communityLock } from './community-lock.mjs'

const roles = [
  'node',
  'node-dsh-adapter',
  'platform',
  'protocol',
  'sdk',
  'source-http',
  'tool-executor',
  'workbench',
  'worker',
]
const packages = roles.map((role) => 'packages/teloa/' + role)
const paths = [
  ...packages,
  'compose.yaml',
  'deploy/community',
  'team-packages',
  'LICENSE',
  'NOTICE',
  'THIRD_PARTY_NOTICES.md',
  'TRADEMARK.md',
  'third-party-licenses',
  'docs/deployment/community-install.md',
  'docs/deployment/pair-a-computer.md',
  'docs/deployment/backup-and-recovery.md',
  'docs/deployment/container-executor.md',
  'config/dsh-baseline.json',
  'config/dsh-package-versions.json',
  'tsconfig.base.json',
  'package.json',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
  ...[
    'prune-community-output.mjs',
    'workspace.mjs',
    'workbench.vite.mjs',
    'workbench-compression.mjs',
    'workbench-pdf.mjs',
    'workbench-spreadsheet.mjs',
  ].map((file) => 'scripts/architecture/' + file),
]
const commands = [
  'build',
  'build:community-native',
  'community:start',
  'community:prepare-voice',
  'community:setup-code',
  'community:team-environment',
  'community:check-tool-isolation',
  'community:skill-executor',
  'community:recovery',
  'community:versions',
]
const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).trimEnd()
// Keep Git's standard archive modes even when the packager has a private tar.umask.
const gitArchive = (cwd, ...args) => git(cwd, '-c', 'tar.umask=0002', 'archive', ...args)
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const save = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

export function packCommunity(repository, output) {
  const commit = git(repository, 'rev-parse', '--verify', 'HEAD^{commit}')
  const date = git(repository, 'show', '-s', '--format=%cI', commit)
  const work = mkdtempSync(join(tmpdir(), 'teloa-source-'))
  let publishing
  try {
    const stage = join(work, 'source')
    mkdirSync(stage)
    // Only committed regular files from the selected paths may enter the build context.
    const entries = git(repository, 'ls-tree', '-r', '-z', commit, '--', ...paths)
      .split('\0')
      .filter(Boolean)
    for (const entry of entries) {
      if (!/^100(644|755) blob /.test(entry)) throw Error('Unsupported release entry: ' + entry)
    }
    const source = join(work, 'source.tar')
    gitArchive(repository, '--format=tar', '--output=' + source, commit, '--', ...paths)
    execFileSync('tar', ['-xf', source, '-C', stage])
    renameSync(join(stage, 'docs/deployment/community-install.md'), join(stage, 'INSTALL.md'))
    const file = (name) => join(stage, name)
    const root = json(file('package.json'))
    const components = packages.map((directory) => {
      const { name, version } = json(file(directory + '/package.json'))
      return { name, version, directory }
    })
    const { version } = components.find(({ name }) => name === '@teloa/platform')
    const scripts = Object.fromEntries(
      commands.map((name) => {
        if (!root.scripts[name]) throw Error('Missing installation command: ' + name)
        return [name, root.scripts[name]]
      }),
    )
    const buildTools = { typescript: root.devDependencies.typescript }
    save(file('package.json'), {
      name: root.name,
      version,
      private: true,
      type: root.type,
      packageManager: root.packageManager,
      engines: root.engines,
      scripts,
      devDependencies: buildTools,
    })
    const workspace = parse(readFileSync(file('pnpm-workspace.yaml'), 'utf8'))
    workspace.packages = ['packages/teloa/*']
    writeFileSync(file('pnpm-workspace.yaml'), stringify(workspace))
    const lock = communityLock(
      parse(readFileSync(file('pnpm-lock.yaml'), 'utf8')),
      packages,
      buildTools,
    )
    writeFileSync(file('pnpm-lock.yaml'), stringify(lock))
    save(file('release-manifest.json'), {
      format: 'teloa.community-source/v1',
      version,
      sourceCommit: commit,
      components,
      packageManager: root.packageManager,
      lockSha256: digest(file('pnpm-lock.yaml')),
      dsh: json(file('packages/teloa/node-dsh-adapter/package.json')).dependencies[
        '@deepseek-ai/dsh'
      ],
      teamCatalogSha256: digest(file('team-packages/index.json')),
    })
    // A temporary Git tree normalizes ordering, modes and timestamps without changing source history.
    git(stage, 'init', '--quiet')
    git(stage, '-c', 'core.autocrlf=false', 'add', '--force', '--', '.')
    const tree = git(stage, 'write-tree')
    const prefix = 'teloa-community-' + version
    const destination = resolve(
      output ??
        join(repository, '.runtime/releases', prefix + '-' + commit.slice(0, 12) + '.tar.gz'),
    )
    mkdirSync(dirname(destination), { recursive: true })
    publishing = mkdtempSync(join(dirname(destination), '.teloa-pack-'))
    const archive = join(publishing, 'release.tar.gz')
    gitArchive(
      stage,
      '--format=tar.gz',
      '--prefix=' + prefix + '/',
      '--mtime=' + date,
      '--output=' + archive,
      tree,
    )
    const sha256 = digest(archive)
    linkSync(archive, destination)
    return { archive: destination, sourceCommit: commit, sha256 }
  } finally {
    if (publishing) rmSync(publishing, { recursive: true, force: true })
    rmSync(work, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { output: { type: 'string' } } })
  console.log(
    JSON.stringify(
      packCommunity(fileURLToPath(new URL('../../', import.meta.url)), values.output),
      null,
      2,
    ),
  )
}
