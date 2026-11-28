import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import {
  networkName,
  platformEntry,
  platformEnvironment,
  readInstallation,
  requireLocalDocker,
  statePath,
} from './native-installation.mjs'
import { nativeTeamImage } from './native-team-image.mjs'
import { enterTeamPreparation } from './native-operator.mjs'

const { values } = parseArgs({
  options: {
    team: { type: 'string' },
    project: { type: 'string' },
    native: { type: 'string' },
    'executor-ipc': { type: 'boolean' },
  },
})
const team = values.team
if (!team || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(team))
  throw new Error('Supply the team UUID with --team')
if (values.native && values.project)
  throw new Error('Choose one native installation or Compose project')
const compose = ['compose', '-f', fileURLToPath(new URL('./compose.yaml', import.meta.url))]
if (values.project) compose.push('-p', values.project)

function run(program, args, input, env = process.env, allowMissing = false) {
  const r = spawnSync(program, args, {
    encoding: 'utf8',
    input,
    env,
    maxBuffer: 1024 * 1024,
    timeout: 120000,
  })
  if (r.error) throw r.error
  if (r.status !== 0) {
    if (
      allowMissing &&
      /no such (volume|container|object|image)|volume [^\n]+ not found/i.test(r.stderr)
    )
      return null
    throw new Error(r.stderr.trim() || 'Deployment command failed')
  }
  return r.stdout.trim()
}
const docker = (args, input, allowMissing) => run('docker', args, input, process.env, allowMissing)
function inspect(type, name) {
  const data = docker([type, 'inspect', name], undefined, true)
  return data === null ? null : JSON.parse(data)[0]
}
let project, image, network, endpoint, admin
if (values.native) {
  await requireLocalDocker()
  const state = statePath(values.native)
  const saved = await readInstallation(state)
  const release = enterTeamPreparation(state)
  process.once('exit', release)
  const active = JSON.parse(await readFile(join(state, 'runtime.json'), 'utf8'))
  if (active.project !== saved.project || active.teamImage !== saved.teamImage)
    throw new Error('Native installation and runtime differ')
  project = saved.project
  network = networkName(project)
  if (inspect('network', network)?.Labels?.['ai.teloa.project'] !== project)
    throw new Error('Expected the private team network for this installation')
  endpoint = active.endpoint
  const env = platformEnvironment(state)
  admin = (action, input) =>
    run(process.execPath, [platformEntry, action, '--team', team], input, env)
  const reserved = JSON.parse(admin('team-environment-info'))
  if (reserved.teamId !== team)
    throw new Error('Native platform did not identify the requested team')
  image = nativeTeamImage(state, project, saved.teamImage, inspect)
} else {
  const assistantId = docker([...compose, 'ps', '-q', 'assistant'])
  if (!assistantId)
    throw new Error('Start the Compose assistant, or select the pnpm installation with --native')
  const assistant = inspect('container', assistantId)
  project = assistant.Config.Labels['com.docker.compose.project']
  image = assistant.Image
  network = Object.keys(assistant.NetworkSettings.Networks).find((name) => {
    const labels = inspect('network', name)?.Labels
    return (
      labels?.['com.docker.compose.project'] === project &&
      labels?.['com.docker.compose.network'] === 'control'
    )
  })
  endpoint = 'ws://platform:3000/node/control'
  admin = (action, input) =>
    docker(
      [...compose, 'exec', '-T', 'platform', 'node', 'lib/server.js', action, '--team', team],
      input,
    )
  const reserved = JSON.parse(admin('team-environment-info'))
  if (reserved.teamId !== team) throw new Error('Deployment did not identify the requested team')
}
if (!project || !network || !/^sha256:[0-9a-f]{64}$/.test(image))
  throw new Error('Cannot identify the deployment control network and installed Node image')
const name = project + '-team-' + team
const existing = inspect('container', name)
const executorDirectory = '/run/teloa/executor'
const executorOption = 'TELOA_TEAM_SKILL_RECEIPT_DIRECTORY=' + executorDirectory
const ownerLabels = { 'ai.teloa.project': project, 'ai.teloa.team': team }
const argsForLabels = Object.entries(ownerLabels).flatMap(([key, value]) => [
  '--label',
  key + '=' + value,
])
function checkOwner(labels) {
  if (Object.entries(ownerLabels).some(([key, value]) => labels?.[key] !== value))
    throw new Error(
      'A Docker resource with that name already belongs to another deployment or team',
    )
}
if (existing) checkOwner(existing.Config.Labels)
const hasExecutor = existing?.Config.Env.includes(executorOption) ?? false
if (existing && values['executor-ipc'] && !hasExecutor)
  throw new Error(
    'The existing team container must be recreated with its original volumes to add --executor-ipc',
  )
function volume(role) {
  const name = project + '_team-' + team + '-' + role
  const existing = inspect('volume', name)
  if (!existing)
    docker(['volume', 'create', ...argsForLabels, '--label', 'ai.teloa.volume=' + role, name])
  const actual = existing ?? inspect('volume', name)
  const labels = actual.Labels
  checkOwner(labels)
  if (labels['ai.teloa.volume'] !== role) throw new Error('Unexpected team volume purpose')
  if (actual.Driver !== 'local' || Object.keys(actual.Options ?? {}).length)
    throw new Error('Expected a standard local team volume')
  return name
}
const state = volume('state'),
  work = volume('work')
const executorVolume = hasExecutor || values['executor-ipc'] ? volume('executor-ipc') : null
const restricted = ['--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true']
const teamCapabilities = ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'SETGID', 'SETUID']
const stateMount = ['--mount', 'type=volume,source=' + state + ',target=/var/lib/teloa/node']
const identity = docker([
  'run',
  '--rm',
  '--pull',
  'never',
  '--network',
  'none',
  ...restricted,
  '--user',
  'node',
  ...stateMount,
  image,
  'identity',
])
const pairing = JSON.parse(admin('pair-team-environment', identity))
if (pairing.nodeKey !== JSON.parse(identity).nodeKey || pairing.binding.teamId !== team)
  throw new Error('Platform pairing does not identify this team and Node')
function validateContainer(container) {
  const labels = container.Config.Labels
  checkOwner(labels)
  if (
    container.Image !== image ||
    labels['ai.teloa.environment'] !== pairing.binding.environmentId ||
    labels['ai.teloa.node'] !== pairing.binding.nodeId
  )
    throw new Error('Review the existing team container image and pairing before replacing it')
  const mounts = container.Mounts.filter((m) => m.Type !== 'tmpfs')
  const executorSettings = container.Config.Env.filter((value) =>
    value.startsWith('TELOA_TEAM_SKILL_RECEIPT_DIRECTORY='),
  )
  const capabilities = new Set(
    (container.HostConfig.CapAdd ?? []).map((cap) => cap.replace(/^CAP_/, '')),
  )
  if (
    container.HostConfig.Privileged ||
    !container.HostConfig.CapDrop?.includes('ALL') ||
    !container.HostConfig.SecurityOpt?.some(
      (value) => value === 'no-new-privileges:true' || value === 'no-new-privileges',
    ) ||
    capabilities.size !== teamCapabilities.length ||
    !teamCapabilities.every((cap) => capabilities.has(cap)) ||
    !container.HostConfig.ReadonlyRootfs ||
    container.Config.User !== '0:0' ||
    !container.Config.Env.includes('TELOA_NODE_ENDPOINT=' + endpoint) ||
    container.Config.Entrypoint?.join(' ') !== 'node' ||
    container.Config.Cmd?.join(' ') !== '/opt/teloa/node/lib/terminals/team-container.js connect' ||
    Object.keys(container.NetworkSettings.Networks).some((n) => n !== network) ||
    mounts.length !== (executorVolume ? 3 : 2) ||
    executorSettings.length !== (executorVolume ? 1 : 0) ||
    (executorVolume &&
      (!container.Config.Env.includes(executorOption) ||
        !mounts.some(
          (m) =>
            m.Type === 'volume' &&
            m.Name === executorVolume &&
            m.Destination === executorDirectory &&
            m.RW === false,
        ))) ||
    !mounts.some(
      (m) => m.Type === 'volume' && m.Name === state && m.Destination === '/var/lib/teloa/node',
    ) ||
    !mounts.some((m) => m.Type === 'volume' && m.Name === work && m.Destination === '/work')
  )
    throw new Error('Review the isolation settings of the existing team container')
}
if (!existing) {
  const args = [
    'container',
    'create',
    '--pull',
    'never',
    '--name',
    name,
    '--network',
    network,
    '--init',
    ...restricted,
    '--user',
    '0:0',
    '--entrypoint',
    'node',
    ...teamCapabilities.flatMap((cap) => ['--cap-add', cap]),
    '--tmpfs',
    '/tmp:exec,mode=1777',
    ...argsForLabels,
    '--label',
    'ai.teloa.node=' + pairing.binding.nodeId,
    '--label',
    'ai.teloa.environment=' + pairing.binding.environmentId,
    ...stateMount,
    '--mount',
    'type=volume,source=' + work + ',target=/work',
    ...(executorVolume
      ? [
          '--mount',
          'type=volume,source=' +
            executorVolume +
            ',target=' +
            executorDirectory +
            ',readonly,volume-nocopy',
          '--env',
          executorOption,
        ]
      : []),
    '--env',
    'TELOA_NODE_ENDPOINT=' + endpoint,
    '--env',
    'TELOA_NODE_PAIRING_JSON=' + JSON.stringify(pairing),
    image,
    '/opt/teloa/node/lib/terminals/team-container.js',
    'connect',
  ]
  try {
    docker(args)
  } catch (error) {
    if (!inspect('container', name)) throw error
  }
}
const actual = existing ?? inspect('container', name)
validateContainer(actual)
if (!actual.State.Running) docker(['container', 'start', actual.Id])
console.log(
  JSON.stringify({
    teamId: team,
    environmentId: pairing.binding.environmentId,
    nodeId: pairing.binding.nodeId,
    container: name,
    ...(executorVolume ? { executorVolume } : {}),
  }),
)
