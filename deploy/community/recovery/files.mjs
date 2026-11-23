import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { helper } from './volumes.mjs'

const deployed = fileURLToPath(new URL('../', import.meta.url))
export const releaseFiles = [
  'compose.yaml',
  'initialize-deployment.mjs',
  'initialize-postgres.sh',
  'initialize-temporal.sh',
  'temporal-config.yaml',
]
export const defaultFiles = releaseFiles.map((name) => join(deployed, name))
const readFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

export async function readFileHandle(path, consume, { privateKey = false } = {}) {
  const fd = await open(path, readFlags)
  try {
    const info = await fd.stat()
    if (!info.isFile()) throw Error('Expected a regular file: ' + path)
    if (
      privateKey &&
      (info.size !== 32 || (process.platform !== 'win32' && (info.mode & 0o077) !== 0))
    )
      throw Error('The recovery key must be a protected 32-byte file')
    return await consume(fd)
  } finally {
    await fd.close()
  }
}
export async function newFile(path, produce) {
  const out = await open(path, 'wx', 0o600)
  try {
    await produce(out)
    await out.sync()
  } finally {
    await out.close()
  }
}
async function fileDigest(fd) {
  const digest = createHash('sha256'),
    chunk = Buffer.allocUnsafe(256 * 1024)
  let offset = 0
  for (;;) {
    const { bytesRead } = await fd.read(chunk, 0, chunk.length, offset)
    if (!bytesRead) return digest.digest('hex')
    digest.update(chunk.subarray(0, bytesRead))
    offset += bytesRead
  }
}
export const checksum = (file) => readFileHandle(file, fileDigest)

export async function validateKeyLocation(directory, file) {
  const path = join(await realpath(dirname(resolve(file))), basename(file))
  const destination = await realpath(directory)
  if (path === destination || path.startsWith(destination + sep))
    throw Error('Keep the credential master key outside the backup directory')
}
export function masterFingerprint(image, volume) {
  const inspect = `
    const fs = require('node:fs')
    const path = '/volume/credential-master.key'
    const info = fs.lstatSync(path, { throwIfNoEntry: false })
    if (!info) process.exit(0)
    if (!info.isFile() || info.size !== 32 || (info.mode & 0o077) !== 0)
      throw Error('Invalid platform master key')
    process.stdout.write(require('node:crypto').createHash('sha256').update(fs.readFileSync(path)).digest('hex'))
  `
  const digest = helper(image, volume, false, ['node', '-e', inspect])
  if (!digest) return null
  if (!/^[a-f0-9]{64}$/.test(digest)) throw Error('Could not verify the platform master key')
  return digest
}
export async function exportKey(image, volume, path) {
  const digest = masterFingerprint(image, volume)
  if (digest && path) {
    await newFile(path, (fd) =>
      helper(image, volume, false, ['cat', '/volume/credential-master.key'], { output: fd.fd }),
    )
    if ((await checksum(path)) !== digest) throw Error('The separate key copy does not match')
  }
  return digest
}
export async function verifyKey(path, expected) {
  if ((await readFileHandle(path, fileDigest, { privateKey: true })) !== expected)
    throw Error('The supplied credential key belongs to a different backup')
}
export async function restoreKey(image, volume, keyFile, digest) {
  await readFileHandle(
    keyFile,
    async (fd) => {
      const bytes = Buffer.alloc(32)
      if ((await fd.read(bytes, 0, 32, 0)).bytesRead !== 32 || hash(bytes) !== digest)
        throw Error('The credential key changed during recovery')
      helper(
        image,
        volume,
        true,
        [
          'sh',
          '-ec',
          'test ! -e /volume/credential-master.key; umask 077; cat > /volume/credential-master.key; chown 1000:1000 /volume/credential-master.key; chmod 0400 /volume/credential-master.key',
        ],
        { input: fd.fd },
      )
      if (masterFingerprint(image, volume) !== digest)
        throw Error('The restored platform master key does not match the recovery point')
    },
    { privateKey: true },
  )
}
export async function saveVolume(image, volume, role, path) {
  const exclusion = role === 'platform-state' ? ['--exclude=./credential-master.key'] : []
  await newFile(path, (fd) =>
    helper(
      image,
      volume,
      false,
      ['tar', '--numeric-owner', '--sparse', ...exclusion, '-czf', '-', '-C', '/volume', '.'],
      { output: fd.fd },
    ),
  )
  return checksum(path)
}
export async function restoreVolume(image, volume, path, expected) {
  await readFileHandle(path, async (fd) => {
    helper(
      image,
      volume,
      true,
      ['sh', '-ec', 'test -z "$(ls -A /volume)" && exec tar --numeric-owner -xzp -f - -C /volume'],
      { input: fd.fd },
    )
    if ((await fileDigest(fd)) !== expected) throw Error('Recovery archive changed during restore')
  })
}
export async function requirePrivateDirectory(path) {
  const s = await lstat(path)
  if (!s.isDirectory() || (process.platform !== 'win32' && (s.mode & 0o077) !== 0))
    throw Error('Use a backup directory accessible only to its owner: ' + path)
}
export function configurationName(name) {
  return typeof name === 'string' && /^[\w.-]{1,180}$/u.test(name) && name !== '.' && name !== '..'
}
export async function copyConfiguration(path, directory, index) {
  const name = basename(path)
  if (!configurationName(name)) throw Error('Invalid recovery configuration filename')
  const folder = index === undefined ? directory : join(directory, 'extra-' + index)
  if (index !== undefined) await mkdir(folder, { mode: 0o700 })
  const dest = join(folder, name)
  await readFileHandle(path, async (fd) => {
    if ((await fd.stat()).size > 16 * 1024 * 1024)
      throw Error('Expected a deployment configuration file')
    await newFile(dest, async (out) => out.writeFile(await fd.readFile()))
  })
  return { name, index, digest: await checksum(dest) }
}
