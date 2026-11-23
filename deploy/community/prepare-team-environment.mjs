import { spawnSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'

const { values } = parseArgs({ options: { team: { type: 'string' }, project: { type: 'string' } } })
const team = values.team
if (!team || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(team))
  throw new Error('Supply the team UUID with --team')
const compose = ['compose', '-f', fileURLToPath(new URL('./compose.yaml', import.meta.url))]
if (values.project) compose.push('-p', values.project)

function docker(args, input, allowMissing = false) {
  const r = spawnSync('docker', args, {
    encoding: 'utf8',
    input,
    maxBuffer: 1024 * 1024,
    timeout: 120000,
  })
  if (r.error) throw r.error
  if (r.status !== 0) {
    if (allowMissing && /no such (volume|container|object)|volume [^\n]+ not found/i.test(r.stderr))
      return null
    throw new Error(r.stderr.trim() || 'Docker command failed')
  }
  return r.stdout.trim()
}
function inspect(type, name) {
  const data = docker([type, 'inspect', name], undefined, true)
  return data === null ? null : JSON.parse(data)[0]
}
const assistantId = docker([...compose, 'ps', '-q', 'assistant'])
if (!assistantId)
  throw new Error('Start the community Compose deployment and its private assistant first')
const assistant = inspect('container', assistantId)
const project = assistant.Config.Labels['com.docker.compose.project']
const image = assistant.Image
const network = Object.keys(assistant.NetworkSettings.Networks).find((name) => {
  const labels = inspect('network', name)?.Labels
  return (
    labels?.['com.docker.compose.project'] === project &&
    labels?.['com.docker.compose.network'] === 'control'
  )
})
if (!project || !network || !/^sha256:[0-9a-f]{64}$/.test(image))
  throw new Error('Cannot identify the deployment control network and installed Node image')
const name = project + '-team-' + team
const teamCli = [...compose, 'exec', '-T', 'platform', 'node', 'lib/server.js']
const reserved = JSON.parse(docker([...teamCli, 'team-environment-info', '--team', team]))
if (reserved.teamId !== team) throw new Error('Deployment did not identify the requested team')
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
function volume(role) {
  const name = project + '_team-' + team + '-' + role
  const existing = inspect('volume', name)
  if (!existing)
    docker(['volume', 'create', ...argsForLabels, '--label', 'ai.teloa.volume=' + role, name])
  const labels = (existing ?? inspect('volume', name)).Labels
  checkOwner(labels)
  if (labels['ai.teloa.volume'] !== role) throw new Error('Unexpected team volume purpose')
  return name
}
const state = volume('state'),
  work = volume('work')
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
const pairing = JSON.parse(docker([...teamCli, 'pair-team-environment', '--team', team], identity))
if (pairing.nodeKey !== JSON.parse(identity).nodeKey || pairing.binding.teamId !== team)
  throw new Error('Platform pairing does not identify this team and Node')
const existing = inspect('container', name)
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
    container.Config.Entrypoint?.join(' ') !== 'node' ||
    container.Config.Cmd?.join(' ') !== '/opt/teloa/node/lib/terminals/team-container.js connect' ||
    Object.keys(container.NetworkSettings.Networks).some((n) => n !== network) ||
    mounts.length !== 2 ||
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
    '--env',
    'TELOA_NODE_ENDPOINT=ws://platform:3000/node/control',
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
  }),
)
