import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  checksum,
  newFile,
  readFileHandle,
  requirePrivateDirectory,
  restoreVolume,
  saveVolume,
} from './files.mjs'
import { docker, ownsVolume, releaseConfig } from './volumes.mjs'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    installation: { type: 'string' },
    volume: { type: 'string' },
    directory: { type: 'string' },
  },
})
const { installation, volume } = values
const scope = /^teloa-extension-([0-9a-f]{64})-state$/.exec(volume ?? '')?.[1]
const [command] = positionals
if (
  positionals.length !== 1 ||
  !['backup', 'verify', 'restore'].includes(command) ||
  !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(installation ?? '') ||
  !scope ||
  !values.directory
)
  throw Error(
    'Use backup|verify|restore --installation UUID --volume STATE_VOLUME --directory PATH',
  )

const directory = resolve(values.directory)
const archive = join(directory, 'state.tar.gz')
const manifest = join(directory, 'manifest.json')
const format = 'teloa.extension-state.cold-backup/v1'
const labels = {
  'ai.teloa.extension.installation': installation,
  'ai.teloa.extension.scope': scope,
  'ai.teloa.extension.role': 'state',
}

function requireStopped() {
  if (docker(['ps', '-q', '--filter', 'volume=' + volume]))
    throw Error('Stop the extension host before accessing its state volume')
}

function checkSource() {
  const [found] = JSON.parse(docker(['volume', 'inspect', volume]))
  if (
    found.Name !== volume ||
    found.Driver !== 'local' ||
    Object.keys(found.Options ?? {}).length ||
    Object.entries(labels).some(([key, value]) => found.Labels?.[key] !== value)
  )
    throw Error('The source volume does not belong to the selected installation and extension')
  requireStopped()
}

async function backup() {
  checkSource()
  const image = releaseConfig().helper
  await mkdir(directory, { mode: 0o700 })
  const stoppedAt = new Date().toISOString()
  const digest = await saveVolume(image, volume, 'extension-state', archive)
  checkSource()
  await newFile(manifest, (fd) =>
    fd.writeFile(JSON.stringify({ format, installation, volume, stoppedAt, digest }) + '\n'),
  )
  return 'backed-up'
}

async function verify() {
  await requirePrivateDirectory(directory)
  const point = await readFileHandle(manifest, async (fd) => {
    if ((await fd.stat()).size > 4096) throw Error('Invalid extension recovery manifest')
    return JSON.parse(await fd.readFile('utf8'))
  })
  if (point?.format !== format || point.installation !== installation || point.volume !== volume)
    throw Error('Recovery point does not match the selected installation and extension')
  if (point.digest !== (await checksum(archive)))
    throw Error('Extension state archive digest mismatch')
  return point.digest
}

async function restore(digest) {
  const image = releaseConfig().helper
  if (docker(['volume', 'ls', '-q', '--filter', 'name=^' + volume + '$']) === volume)
    throw Error('The destination state volume already exists')
  const attempt = randomUUID()
  docker([
    'volume',
    'create',
    ...Object.entries({ ...labels, 'ai.teloa.recovery': attempt }).flatMap(([k, v]) => [
      '--label',
      k + '=' + v,
    ]),
    volume,
  ])
  if (!ownsVolume(volume, attempt))
    throw Error('Destination volume acquired by a different restore')
  try {
    checkSource()
    await restoreVolume(image, volume, archive, digest)
    requireStopped()
  } catch (error) {
    if (ownsVolume(volume, attempt)) docker(['volume', 'rm', volume])
    throw error
  }
  return 'restored-stopped'
}

let state
if (command === 'backup') state = await backup()
else {
  const digest = await verify()
  state = command === 'restore' ? await restore(digest) : 'verified'
}
process.stdout.write(JSON.stringify({ state, installation, volume }) + '\n')
