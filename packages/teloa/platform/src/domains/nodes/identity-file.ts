import { createPrivateKey, generateKeyPairSync, randomUUID } from 'node:crypto'
import { link, mkdir, open, unlink, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname } from 'node:path'

async function existingKey(path: string) {
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const stat = await file.stat()
    if (!stat.isFile() || (process.platform !== 'win32' && (stat.mode & 0o077) !== 0))
      throw new Error('Use an owner-only file for the platform Node signing key')
    const key = createPrivateKey(await file.readFile())
    if (key.asymmetricKeyType !== 'ed25519')
      throw new Error('Expected an Ed25519 platform Node signing key')
    return key
  } finally {
    await file.close()
  }
}

export async function platformIdentity(path: string) {
  try {
    return await existingKey(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temp = path + '.' + randomUUID() + '.tmp'
  const key = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' })
  await writeFile(temp, key, { flag: 'wx', mode: 0o600 })
  try {
    // Publish a complete key exactly once even if two serving processes start together.
    try {
      await link(temp, path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  } finally {
    await unlink(temp)
  }
  return existingKey(path)
}
