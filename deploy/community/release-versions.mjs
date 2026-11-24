import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { readInstallation, repository, requireLocalDocker } from './native-installation.mjs'
import { docker, requireProject } from './recovery/volumes.mjs'
import {
  componentDigest,
  installedNativeComponents,
  journalVersion,
} from './release/components.mjs'

const { values } = parseArgs({
  options: { project: { type: 'string' }, native: { type: 'string' } },
})
if (Boolean(values.native) === Boolean(values.project))
  throw Error('Choose --native STATE_DIRECTORY or --project COMPOSE_PROJECT')

const state = values.native ? resolve(values.native) : undefined
const project = state ? (await readInstallation(state)).project : values.project
requireProject(project)

function container(service, includeStopped = false) {
  const result = docker([
    'ps',
    ...(includeStopped ? ['-a'] : []),
    '--no-trunc',
    '-q',
    '--filter',
    'label=com.docker.compose.project=' + project,
    '--filter',
    'label=com.docker.compose.service=' + service,
  ])
  if (!/^[a-f0-9]{64}$/.test(result))
    throw Error('Expected one ' + service + ' container in the selected installation')
  return result
}

function image(id) {
  return docker(['inspect', '--format', '{{.Image}}', id])
}

function nativePrograms() {
  let running
  try {
    running = JSON.parse(readFileSync(join(state, 'runtime.json'), 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT')
      throw Error('Start the selected native installation', { cause: error })
    throw error
  }
  if (running.project !== project || !Number.isSafeInteger(running.pid) || running.pid < 1)
    throw Error('Start the selected native installation')
  process.kill(running.pid, 0)
  const components = installedNativeComponents(repository)
  if (componentDigest(components) !== running.release?.digest)
    throw Error(
      'The installed programs differ from the native startup receipt. Inspect from the same checkout and Node.js version, or restart to verify the new build.',
    )
  return {
    components,
    launcher: running.release.launcher,
    images: {},
    journal: journalVersion(join(state, 'node/journal.sqlite')),
  }
}

function composePrograms() {
  const source = readFileSync(new URL('./release/components.mjs', import.meta.url), 'utf8')
  const command =
    source + '\nconsole.log(JSON.stringify(installedContainerComponent(process.argv[1])))'
  const images = {},
    components = {}
  const ids = {
    platform: container('platform'),
    node: container('assistant'),
    worker: container('worker'),
  }
  let journal
  for (const [role, id] of Object.entries(ids)) {
    images[role] = image(id)
    const result = JSON.parse(
      docker(['exec', id, 'node', '--input-type=module', '-e', command, role]),
    )
    components[role] = result.component
    if (role === 'node') journal = result.journal
  }
  return { components, images, journal }
}

function databaseVersions(id) {
  const query = (db, sql) =>
    JSON.parse(
      docker([
        'exec',
        '-e',
        'PGOPTIONS=-c default_transaction_read_only=on',
        id,
        'psql',
        '-XAt',
        '-U',
        'postgres',
        '-d',
        db,
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        sql,
      ]),
    )
  const business = query(
    'teloa',
    "SELECT json_build_object('min',min(version),'max',max(version),'count',count(*),'postgres',current_setting('server_version')) FROM teloa_migrations",
  )
  if (business.min !== 1 || business.max !== business.count)
    throw Error('The business migration history has a gap')
  const workflowSchema = (database) => {
    const rows = query(
      database,
      "SELECT json_agg(json_build_object('current',curr_version,'minimumCompatible',min_compatible_version)) FROM schema_version",
    )
    if (rows?.length !== 1 || !rows[0].current || !rows[0].minimumCompatible)
      throw Error('Cannot identify the installed Temporal schema for ' + database)
    return rows[0]
  }
  return {
    postgres: business.postgres,
    business: business.max,
    temporal: workflowSchema('temporal'),
    visibility: workflowSchema('temporal_visibility'),
  }
}

if (state) await requireLocalDocker()
const { components, launcher, journal, images } = state ? nativePrograms() : composePrograms()
const db = container('database'),
  temporal = container('temporal')
const databases = databaseVersions(db)
if (components.platform.businessSchema !== databases.business)
  throw Error('The business schema does not match the installed platform')
if (components.platform.protocol.wire !== components.node.protocol.wire)
  throw Error('Installed platform and Node protocol versions differ')
if (!Number.isSafeInteger(journal) || journal <= 0)
  throw Error('Cannot identify the Node journal schema')
const server = docker(['exec', temporal, 'temporal-server', '--version'])
const version = /^temporal version ([\w.+-]+)$/m.exec(server)?.[1]
if (!version) throw Error('Cannot identify the installed Temporal server')
const compose = { name: 'docker compose', version: docker(['compose', 'version', '--short']) }
const report = {
  format: 1,
  edition: 'community',
  version: components.platform.version,
  mode: state ? 'native' : 'compose',
  components,
  launcher: launcher ?? compose,
  compose,
  dockerEngine: docker(['version', '--format', '{{.Server.Version}}']),
  temporalServer: version,
  databases: { ...databases, nodeJournal: journal },
  images: {
    ...images,
    database: image(db),
    temporal: image(temporal),
    schemaInstaller: image(container('temporal-schema', true)),
  },
}
process.stdout.write(JSON.stringify(report, null, 2) + '\n')
