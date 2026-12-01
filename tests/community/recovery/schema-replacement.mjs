import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs, promisify } from 'node:util'
import { isolatedCompose, until } from '../compose-project.mjs'
import { owner, pg } from './scenario.mjs'

const { values } = parseArgs({
  options: {
    'previous-platform': { type: 'string' },
    platform: { type: 'string' },
    evidence: { type: 'string' },
  },
})
const previous = values['previous-platform']
const next = values.platform
if (!previous || !next) throw Error('Provide --previous-platform and --platform')

const source = isolatedCompose({ platform: previous })
const restored = isolatedCompose({ platform: previous })
const temporary = await mkdtemp(join(tmpdir(), 'teloa-schema-replacement-'))
const directory = join(temporary, 'snapshot')
const keyFile = join(temporary, 'credential-key')
const replacement = join(temporary, 'platform.yaml')
const exec = promisify(execFile)

async function recover(command, deploy) {
  const { stdout } = await exec(process.execPath, [
    'deploy/community/recovery.mjs',
    command,
    '--project',
    deploy.project,
    '--directory',
    directory,
    '--key-file',
    keyFile,
  ])
  return JSON.parse(stdout)
}

async function schema(deploy) {
  const rows = await pg(
    deploy,
    'teloa',
    'SELECT json_agg(m ORDER BY version) FROM teloa_migrations m',
  )
  return JSON.parse(rows)
}

async function replace(image, ...flags) {
  await writeFile(replacement, JSON.stringify({ services: { platform: { image } } }))
  await source.docker([
    'compose',
    '-f',
    'deploy/community/compose.yaml',
    '-f',
    replacement,
    '-p',
    source.project,
    'up',
    '-d',
    '--no-deps',
    '--force-recreate',
    '--no-build',
    '--pull',
    'never',
    ...flags,
    'platform',
  ])
  const container = await source.compose(['ps', '-aq', 'platform'])
  const identity = await source.docker(['inspect', '--format', '{{.Image}}', container])
  assert.equal(identity, await source.docker(['image', 'inspect', '--format', '{{.Id}}', image]))
  return { container, identity }
}

const start = (deploy, ...services) =>
  deploy.compose(['up', '-d', '--wait', '--no-build', '--pull', 'never', ...services])
const projectFields = { goal: '核对维护前的工作记录', acceptance: '保留同一个项目' }
const createProject = (json, title) =>
  json('POST', '/api/projects', {
    requestId: randomUUID(),
    fields: { ...projectFields, title, employeeIds: [] },
  })
const projectState = ({ id, title, goal, acceptance, revision }) => ({
  id,
  title,
  goal,
  acceptance,
  revision,
})

try {
  await source.compose(['create', '--no-build', '--pull', 'never'])
  // Keep the Worker stopped until the platform has migrated the database.
  await start(source, 'platform', 'temporal')
  const initial = await owner(source, true)
  const credential = await initial.json('POST', '/api/credentials', {
    name: '维护验收凭据',
    value: randomUUID(),
  })
  const project = await createProject(initial.json, '升级前已保存')
  const path = '/api/projects/' + project.id
  const originalProject = projectState(await initial.json('GET', path))
  assert.deepEqual(originalProject, {
    ...projectFields,
    id: project.id,
    title: '升级前已保存',
    revision: 0,
  })
  const previousRows = await schema(source)
  assert.ok(previousRows.length > 0)

  await source.compose(['stop', '-t', '35', 'platform'])
  await source.compose(['stop', '-t', '35', 'temporal'])
  await source.compose(['stop', '-t', '45', 'database'])
  const snapshot = await recover('backup', source)
  assert.equal(snapshot.credentialKey, 'saved-separately')
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'))
  assert.equal((await recover('verify', source)).status, 'verified')

  await start(source, 'database')
  assert.equal(
    await pg(source, 'teloa', 'SELECT system_identifier FROM pg_control_system()'),
    manifest.cluster,
  )
  const upgraded = await replace(next, '--wait')
  const upgradedRows = await schema(source)
  assert.ok(upgradedRows.length > previousRows.length, 'Expected numbered migrations')
  assert.deepEqual(upgradedRows.slice(0, previousRows.length), previousRows)
  assert.deepEqual(
    upgradedRows.map(({ version }) => version),
    upgradedRows.map((_, i) => i + 1),
  )
  const afterUpgrade = await owner(source)
  assert.deepEqual(projectState(await afterUpgrade.json('GET', path)), originalProject)
  const newProject = await createProject(afterUpgrade.json, '仅升级后保存')
  const newPath = '/api/projects/' + newProject.id

  const rejected = await replace(previous)
  assert.equal(rejected.identity, manifest.sourceImages.platform)
  const exitCode = await until(
    () =>
      source.docker([
        'inspect',
        '--format',
        '{{.State.Status}}:{{.State.ExitCode}}',
        rejected.container,
      ]),
    (state) => state.startsWith('exited:'),
    'previous platform rejecting the upgraded database',
  )
  assert.notEqual(exitCode, 'exited:0')
  const logs = await exec('docker', ['logs', rejected.container])
  assert.match(logs.stdout + logs.stderr, /Unsupported Teloa database schema/)
  assert.deepEqual(await schema(source), upgradedRows)

  await replace(next, '--wait')
  const current = await owner(source)
  assert.deepEqual(projectState(await current.json('GET', path)), originalProject)
  assert.equal((await current.json('GET', newPath)).id, newProject.id)
  assert.deepEqual(await schema(source), upgradedRows)
  await source.compose(['stop', '-t', '35', 'platform'])
  await source.compose(['stop', '-t', '45', 'database'])

  assert.equal((await recover('restore', restored)).status, 'restored-stopped')
  await start(restored, 'platform')
  const recovered = await owner(restored)
  assert.deepEqual(await schema(restored), previousRows)
  assert.deepEqual(projectState(await recovered.json('GET', path)), originalProject)
  assert.equal((await recovered.api('GET', newPath)).status, 404)
  assert.ok(
    (await recovered.json('GET', '/api/credentials')).credentials.some(
      (entry) => entry.id === credential.id,
    ),
  )

  const result = {
    previous: { image: manifest.sourceImages.platform, business: previousRows.length },
    next: { image: upgraded.identity, business: upgradedRows.length },
    refused: exitCode,
    restored: { business: previousRows.length, volumes: snapshot.volumes },
    originalProjectPreserved: true,
    postUpgradeProjectPreservedInSource: true,
    postUpgradeProjectAbsentAtRestorePoint: true,
  }
  if (values.evidence) {
    await mkdir(values.evidence, { recursive: true })
    await writeFile(
      join(values.evidence, 'schema-replacement.json'),
      JSON.stringify(result, null, 2) + '\n',
    )
  }
  console.log(JSON.stringify(result))
} finally {
  const clean = (deploy) => deploy.compose(['down', '-v', '--remove-orphans', '-t', '8'])
  try {
    await clean(restored)
  } finally {
    try {
      await clean(source)
    } finally {
      await rm(temporary, { recursive: true, force: true })
    }
  }
}
