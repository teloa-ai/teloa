import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const composeFile = fileURLToPath(new URL('../compose.yaml', import.meta.url))
const composeLabel = 'com.docker.compose.project'
const teamLabel = 'ai.teloa.project'
const teamVolume = /^team-([a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12})-(state|work)$/
const safeRole = /^[a-z0-9][a-z0-9_-]{0,100}$/

export function docker(args, { input, output } = {}) {
  const run = spawnSync('docker', args, {
    encoding: 'utf8',
    stdio: [input ?? 'ignore', output ?? 'pipe', 'pipe'],
    maxBuffer: 8 * 1024 * 1024,
  })
  if (run.error) throw run.error
  if (run.status !== 0) throw Error(run.stderr?.trim() || 'Docker command failed')
  return run.stdout?.trim() ?? ''
}

const lines = (text) => text.split('\n').filter(Boolean)
export const nameOf = (project, role) => project + '_' + role
export function requireProject(project) {
  if (!/^[a-z0-9][a-z0-9_-]{0,90}$/.test(project ?? ''))
    throw Error('Supply the Compose project name with --project')
}

export function releaseConfig() {
  const config = JSON.parse(docker(['compose', '-f', composeFile, 'config', '--format', 'json']))
  return {
    base: Object.keys(config.volumes).sort(),
    helper: config.services.initialize.image,
    database: config.services.database.image,
  }
}

export function validateVolumes(parts, base) {
  const roles = new Set()
  for (const { role } of parts) {
    if (typeof role !== 'string' || !safeRole.test(role) || roles.has(role))
      throw Error('Invalid or duplicate recovery volume')
    if (!base.includes(role) && !teamVolume.test(role))
      throw Error('Unsupported volume in the standard community installation: ' + role)
    roles.add(role)
  }
  if (base.some((role) => !roles.has(role))) throw Error('Missing a standard Compose volume')
  for (const role of roles) {
    const match = teamVolume.exec(role)
    if (match && !roles.has('team-' + match[1] + (match[2] === 'work' ? '-state' : '-work')))
      throw Error('Incomplete volume pair for team ' + match[1])
  }
}

function namesWithLabel(project, label) {
  return lines(docker(['volume', 'ls', '-q', '--filter', 'label=' + label + '=' + project]))
}
export function inventory(project, base) {
  const names = [...namesWithLabel(project, composeLabel), ...namesWithLabel(project, teamLabel)]
  if (!names.length) throw Error('No community volumes found for the selected Compose project')
  const volumes = []
  const ipcTeams = []
  for (const v of JSON.parse(docker(['volume', 'inspect', ...names]))) {
    const labels = v.Labels ?? {}
    const team = labels['ai.teloa.team']
    const role =
      labels[composeLabel] === project
        ? labels['com.docker.compose.volume']
        : 'team-' + team + '-' + labels['ai.teloa.volume']
    if (
      v.Driver !== 'local' ||
      Object.keys(v.Options ?? {}).length ||
      v.Name !== nameOf(project, role)
    )
      throw Error('Volume is outside the standard local layout: ' + v.Name)
    if (
      labels[teamLabel] === project &&
      !labels[composeLabel] &&
      labels['ai.teloa.volume'] === 'executor-ipc'
    )
      ipcTeams.push(team)
    else volumes.push({ role })
  }
  validateVolumes(volumes, base)
  // Sockets can be recreated from the registration. The team's state and work still form a backup pair.
  for (const team of ipcTeams) {
    if (!volumes.some((v) => v.role === 'team-' + team + '-state'))
      throw Error('Executor socket volume has no corresponding team: ' + team)
  }
  return volumes.sort((a, b) => a.role.localeCompare(b.role, 'en'))
}
export function checkQuiescent(project, volumes) {
  for (const { role } of volumes) {
    const volume = nameOf(project, role)
    if (docker(['ps', '-q', '--filter', 'volume=' + volume]))
      throw Error('Stop all services using the volume before backup: ' + volume)
  }
}

export function requireEmptyProject(project, parts) {
  for (const label of [composeLabel, teamLabel]) {
    if (
      namesWithLabel(project, label).length ||
      docker(['ps', '-aq', '--filter', 'label=' + label + '=' + project]) ||
      docker(['network', 'ls', '-q', '--filter', 'label=' + label + '=' + project])
    )
      throw Error('Restore requires an unused destination project: ' + project)
  }
  const names = new Set(lines(docker(['volume', 'ls', '-q'])))
  if (parts.some(({ role }) => names.has(nameOf(project, role))))
    throw Error('A destination volume already exists')
}

const recoveryLabel = 'ai.teloa.recovery'
export function createVolume(project, part, attempt) {
  const name = nameOf(project, part.role)
  const team = teamVolume.exec(part.role)
  const labels = team
    ? { [teamLabel]: project, 'ai.teloa.team': team[1], 'ai.teloa.volume': team[2] }
    : { [composeLabel]: project, 'com.docker.compose.volume': part.role }
  // Compose's configuration hash includes the original project name. Only transfer the logical role.
  labels[recoveryLabel] = attempt
  docker([
    'volume',
    'create',
    ...Object.entries(labels).flatMap(([k, v]) => ['--label', k + '=' + v]),
    name,
  ])
  if (!ownsVolume(name, attempt)) throw Error('Destination volume acquired by a different restore')
  return name
}
export function ownsVolume(name, attempt) {
  return (
    docker([
      'volume',
      'inspect',
      '--format',
      '{{ index .Labels "' + recoveryLabel + '" }}',
      name,
    ]) === attempt
  )
}

export function helper(image, volume, writable, command, io) {
  return docker(
    [
      'run',
      '--rm',
      '--pull',
      'never',
      '--network',
      'none',
      '--read-only',
      '--security-opt',
      'no-new-privileges:true',
      '--cap-drop',
      'ALL',
      '--cap-add',
      'DAC_OVERRIDE',
      ...(writable ? ['--cap-add', 'CHOWN', '--cap-add', 'FOWNER'] : []),
      '--user',
      '0:0',
      '--mount',
      'type=volume,source=' +
        volume +
        ',target=/volume,volume-nocopy' +
        (writable ? '' : ',readonly'),
      ...(io?.input !== undefined ? ['-i'] : []),
      '--entrypoint',
      command[0],
      image,
      ...command.slice(1),
    ],
    io,
  )
}

export function databaseIdentity(image, volume) {
  const info = helper(image, volume, false, [
    'sh',
    '-ec',
    'test ! -L /volume/pg_wal && test -z "$(ls -A /volume/pg_tblspc)" && LC_ALL=C pg_controldata /volume',
  ])
  if (!/^Database cluster state:\s+shut down\s*$/m.test(info))
    throw Error('PostgreSQL must complete a clean shutdown before backup or restore')
  const id = /^Database system identifier:\s+(\d+)\s*$/m.exec(info)?.[1]
  if (!id) throw Error('Cannot identify the PostgreSQL cluster')
  return id
}
