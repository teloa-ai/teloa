import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  checkQuiescent,
  createVolume,
  databaseIdentity,
  docker,
  inventory,
  nameOf,
  ownsVolume,
  releaseConfig,
  requireEmptyProject,
  requireProject,
  validateVolumes,
} from './recovery/volumes.mjs'
import {
  checksum,
  configurationName,
  copyConfiguration,
  defaultFiles,
  exportKey,
  newFile,
  readFileHandle,
  masterFingerprint,
  releaseFiles,
  requirePrivateDirectory,
  restoreKey,
  restoreVolume,
  saveVolume,
  validateKeyLocation,
  verifyKey,
} from './recovery/files.mjs'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    project: { type: 'string' },
    directory: { type: 'string' },
    'key-file': { type: 'string' },
    config: { type: 'string', multiple: true, default: [] },
  },
})
const command = positionals[0]
if (
  positionals.length !== 1 ||
  !['backup', 'verify', 'restore'].includes(command) ||
  !values.directory
)
  throw Error(
    'Use backup|verify|restore --directory PATH [--project NAME] [--key-file PATH] [--config FILE]',
  )
const directory = resolve(values.directory)
const project = values.project
const keyFile = values['key-file']
if (command !== 'verify') requireProject(project)
if (command !== 'backup' && values.config.length)
  throw Error('Supply configuration files when making the backup')
const layout = releaseConfig()
const volumeFile = (role) => join(directory, 'volumes', role + '.tar.gz')
const manifestPath = join(directory, 'manifest.json')
const format = 'teloa.community.cold-backup/v1'
const validDigest = (s) => typeof s === 'string' && /^[a-f\d]{64}$/.test(s)

function capturedImages() {
  const ids = docker(['ps', '-aq', '--filter', 'label=com.docker.compose.project=' + project])
    .split('\n')
    .filter(Boolean)
  if (!ids.length)
    throw Error('Stop the Compose project without removing its containers before backup')
  const entries = docker([
    'inspect',
    '--format',
    '{{index .Config.Labels "com.docker.compose.service"}} {{.Image}}',
    ...ids,
  ])
    .split('\n')
    .map((line) => line.split(' '))
  const images = Object.fromEntries(entries)
  if (images.database !== docker(['image', 'inspect', '--format', '{{.Id}}', layout.database]))
    throw Error('The installed PostgreSQL image differs from this release')
  return images
}
async function backup() {
  const volumes = inventory(project, layout.base)
  checkQuiescent(project, volumes)
  const sourceImages = capturedImages()
  const cluster = databaseIdentity(layout.database, nameOf(project, 'database-data'))
  const stoppedAt = new Date().toISOString()
  // An incomplete directory never has a published manifest and cannot replace an older backup.
  await mkdir(directory, { mode: 0o700 })
  if (keyFile) await validateKeyLocation(directory, keyFile)
  const configDir = join(directory, 'configuration')
  await mkdir(configDir, { mode: 0o700 })
  await mkdir(join(directory, 'volumes'), { mode: 0o700 })
  const configuration = []
  for (const file of defaultFiles) configuration.push(await copyConfiguration(file, configDir))
  for (const [index, file] of values.config.entries())
    configuration.push(await copyConfiguration(file, configDir, index + 1))
  const keyDigest = await exportKey(layout.helper, nameOf(project, 'platform-state'), keyFile)
  for (const part of volumes) {
    part.digest = await saveVolume(
      layout.helper,
      nameOf(project, part.role),
      part.role,
      volumeFile(part.role),
    )
  }
  checkQuiescent(project, volumes)
  const currentRoles = inventory(project, layout.base).map((v) => v.role)
  if (currentRoles.join() !== volumes.map((v) => v.role).join())
    throw Error('The set of volumes changed during backup')
  const manifest = { format, stoppedAt, cluster, sourceImages, configuration, keyDigest, volumes }
  await newFile(manifestPath, (fd) => fd.writeFile(JSON.stringify(manifest, null, 2) + '\n'))
  return {
    stoppedAt,
    volumes: volumes.length,
    credentialKey: keyDigest
      ? keyFile
        ? 'saved-separately'
        : 'required-separately'
      : 'absent-at-source',
  }
}
async function verify() {
  await requirePrivateDirectory(directory)
  if (keyFile) await validateKeyLocation(directory, keyFile)
  const manifest = await readFileHandle(manifestPath, async (fd) => {
    if ((await fd.stat()).size > 4 * 1024 * 1024) throw Error('Invalid recovery manifest size')
    return JSON.parse(await fd.readFile('utf8'))
  })
  if (
    manifest.format !== format ||
    !/^\d+$/.test(manifest.cluster) ||
    !Array.isArray(manifest.configuration) ||
    !Array.isArray(manifest.volumes) ||
    !(manifest.keyDigest === null || validDigest(manifest.keyDigest))
  )
    throw Error('Unrecognized or incomplete recovery manifest')
  validateVolumes(manifest.volumes, layout.base)
  const files = new Set()
  for (const { name, index, digest } of manifest.configuration) {
    if (
      !configurationName(name) ||
      (index !== undefined && (!Number.isSafeInteger(index) || index < 1))
    )
      throw Error('Invalid configuration entry')
    const relative = index === undefined ? name : join('extra-' + index, name)
    if (
      files.has(relative) ||
      !validDigest(digest) ||
      (await checksum(join(directory, 'configuration', relative))) !== digest
    )
      throw Error('Recovery configuration missing or damaged')
    files.add(relative)
  }
  if (releaseFiles.some((name) => !files.has(name))) throw Error('Incomplete release configuration')
  for (const { role, digest } of manifest.volumes) {
    if (!validDigest(digest) || (await checksum(volumeFile(role))) !== digest)
      throw Error('Recovery volume digest mismatch: ' + role)
  }
  if (keyFile) await verifyKey(keyFile, manifest.keyDigest)
  return manifest
}
async function restore(manifest) {
  requireEmptyProject(project, manifest.volumes)
  if (
    manifest.sourceImages?.database !==
    docker(['image', 'inspect', '--format', '{{.Id}}', layout.database])
  )
    throw Error('Use the verified PostgreSQL image and architecture from the source installation')
  const attempt = randomUUID(),
    created = []
  try {
    for (const part of manifest.volumes) {
      const volume = createVolume(project, part, attempt)
      created.push(volume)
      await restoreVolume(layout.helper, volume, volumeFile(part.role), part.digest)
    }
    if (databaseIdentity(layout.database, nameOf(project, 'database-data')) !== manifest.cluster)
      throw Error('Restored PostgreSQL cluster does not match the backup')
    if (masterFingerprint(layout.helper, nameOf(project, 'platform-state')) !== null)
      throw Error('The platform data archive unexpectedly includes a credential master key')
    if (keyFile)
      await restoreKey(
        layout.helper,
        nameOf(project, 'platform-state'),
        keyFile,
        manifest.keyDigest,
      )
  } catch (error) {
    const retained = []
    for (const volume of created.reverse()) {
      try {
        if (ownsVolume(volume, attempt)) docker(['volume', 'rm', volume])
      } catch {
        retained.push(volume)
      }
    }
    if (retained.length)
      throw Error('Restore failed; inspect these incomplete volumes: ' + retained.join(', '), {
        cause: error,
      })
    throw error
  }
}
try {
  if (command === 'backup') console.log(JSON.stringify(await backup()))
  else {
    const manifest = await verify()
    if (command === 'restore') await restore(manifest)
    console.log(
      JSON.stringify({
        status: command === 'restore' ? 'restored-stopped' : 'verified',
        stoppedAt: manifest.stoppedAt,
        volumes: manifest.volumes.length,
        credentialKey: manifest.keyDigest
          ? keyFile
            ? 'verified'
            : 'required-separately'
          : 'absent-at-source',
      }),
    )
  }
} catch (error) {
  // Only the operator chooses how to handle an incomplete destination. Keep its diagnostics.
  console.error(error.message)
  process.exitCode = 1
}
