import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { isIPv4 } from 'node:net'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
export const repository = fileURLToPath(new URL('../../', import.meta.url))
export const defaultState = join(homedir(), '.teloa', 'community')
export const platformEntry = join(repository, 'packages/teloa/platform/lib/server.js')
export const nodeEntry = join(repository, 'packages/teloa/node/lib/cli.js')
export const workerEntry = join(repository, 'packages/teloa/worker/lib/server.js')

export async function privateDirectory(path) {
  await mkdir(path, { recursive: true, mode: 0o700 })
  const info = await stat(path)
  if (
    !info.isDirectory() ||
    (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))
  )
    throw new Error('Use a private state directory owned by the current account: ' + path)
}

export async function writePrivate(path, value) {
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, value, { mode: 0o600, flag: 'wx' })
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}

export async function readInstallation(state) {
  return validInstallation(JSON.parse(await readFile(join(state, 'installation.json'), 'utf8')))
}

export function validInstallation(saved) {
  if (
    !/^teloa-native-[0-9a-f]{16}$/.test(saved.project) ||
    typeof saved.teamImage !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:/@-]{0,254}$/.test(saved.teamImage) ||
    !Number.isInteger(saved.nodePort) ||
    saved.nodePort < 1 ||
    saved.nodePort > 65535
  )
    throw new Error('Invalid saved native installation')
  return saved
}

export function baseEnvironment() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !name.startsWith('TELOA_') &&
        !['COMPOSE_PROJECT_NAME', 'COMPOSE_FILE', 'COMPOSE_PROFILES'].includes(name),
    ),
  )
}

export function platformEnvironment(state) {
  return {
    ...baseEnvironment(),
    TELOA_DATABASE_URL_FILE: join(state, 'platform', 'business-url'),
    TELOA_PLATFORM_IDENTITY_FILE: join(state, 'platform', 'node-signing.key'),
    TELOA_TEAM_CATALOG_DIR: process.env.TELOA_TEAM_CATALOG_DIR || join(repository, 'team-packages'),
    TELOA_MANUAL_FEEDBACK: process.env.TELOA_MANUAL_FEEDBACK ?? 'true',
    ...(process.env.TELOA_TEAM_CATALOG_INDEX
      ? { TELOA_TEAM_CATALOG_INDEX: process.env.TELOA_TEAM_CATALOG_INDEX }
      : {}),
  }
}

export function composeArgs(project) {
  return [
    'compose',
    '-f',
    join(repository, 'deploy/community/compose.yaml'),
    '-f',
    join(repository, 'deploy/community/native-infrastructure.yaml'),
    '-p',
    project,
  ]
}

export async function docker(args, signal) {
  try {
    const r = await run('docker', args, {
      env: baseEnvironment(),
      cwd: repository,
      maxBuffer: 2 * 1024 * 1024,
      signal,
    })
    return r.stdout.trim()
  } catch (error) {
    if (signal?.aborted) throw signal.reason
    throw new Error(
      error.stderr?.trim()?.slice(-2500) || 'Could not run Docker: ' + (error.code ?? 'unknown'),
      { cause: error },
    )
  }
}

export function networkName(project) {
  return project + '-teams'
}

export async function requireLocalDocker(signal) {
  let endpoint = process.env.DOCKER_HOST
  if (!endpoint || process.env.DOCKER_CONTEXT) {
    const context = await docker(['context', 'show'], signal)
    const [entry] = JSON.parse(await docker(['context', 'inspect', context], signal))
    endpoint = entry?.Endpoints?.docker?.Host
  }
  if (/^(unix|npipe):\/\//.test(endpoint ?? '')) return
  const remote = endpoint && URL.canParse(endpoint) ? new URL(endpoint) : undefined
  if (remote?.protocol === 'tcp:' && ['127.0.0.1', '[::1]', 'localhost'].includes(remote.hostname))
    return
  throw new Error(
    'The native launcher needs the Docker engine on this computer. Select the local Docker context.',
  )
}

export async function teamNetwork(project, signal) {
  const name = networkName(project)
  if (
    !(await docker(
      ['network', 'ls', '--filter', 'name=^' + name + '$', '--format', '{{.Name}}'],
      signal,
    ))
  )
    await docker(
      [
        'network',
        'create',
        '--label',
        'ai.teloa.project=' + project,
        '--label',
        'ai.teloa.role=team-network',
        name,
      ],
      signal,
    )
  const [network] = JSON.parse(await docker(['network', 'inspect', name], signal))
  if (
    network.Driver !== 'bridge' ||
    network.Labels?.['ai.teloa.project'] !== project ||
    network.Labels?.['ai.teloa.role'] !== 'team-network'
  )
    throw new Error('The native team network has a different owner or driver')
  const desktop = (await docker(['info', '--format', '{{.OperatingSystem}}'], signal)).includes(
    'Docker Desktop',
  )
  if (desktop) return { bind: '127.0.0.1', target: 'host.docker.internal' }
  const gateway = network.IPAM.Config.find((entry) => isIPv4(entry.Gateway ?? ''))?.Gateway
  if (process.platform !== 'linux' || !gateway)
    throw new Error('Use a local Docker Engine or Docker Desktop for native startup')
  return { bind: gateway, target: gateway }
}

export async function provisionInfrastructure(project, state, signal) {
  const compose = (args) => docker([...composeArgs(project), ...args], signal)
  await compose(['up', '-d', '--wait', 'database', 'temporal'])
  await compose(['run', '--rm', '--no-deps', 'temporal-namespace'])
  const endpoint = async (service, port) => {
    const value = await compose(['port', service, String(port)])
    if (!/^127\.0\.0\.1:\d+$/.test(value))
      throw new Error('Expected ' + service + ' to listen only on loopback')
    return value
  }
  const [database, temporal, credential] = await Promise.all([
    endpoint('database', 5432),
    endpoint('temporal', 7233),
    compose(['run', '--rm', '--no-deps', 'native-business-url']),
  ])
  const business = new URL(credential)
  if (
    business.protocol !== 'postgresql:' ||
    business.username !== 'teloa_business' ||
    business.hostname !== 'database' ||
    business.pathname !== '/teloa'
  )
    throw new Error('The installation did not supply its business database role')
  business.host = database
  await writePrivate(join(state, 'platform', 'business-url'), business.href)
  return temporal
}

export const statePath = (value) => resolve(value ?? defaultState)
