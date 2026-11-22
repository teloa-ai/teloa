import { randomBytes, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, mkdir, link, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
async function readMaster(path: string) {
  const fd = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const stat = await fd.stat()
    if (
      !stat.isFile() ||
      stat.size !== 32 ||
      (process.platform !== 'win32' && (stat.mode & 0o077) !== 0)
    )
      throw new Error('Use a protected 32-byte platform master key')
    return await fd.readFile()
  } finally {
    await fd.close()
  }
}
export async function platformMaster(path: string, create: boolean) {
  try {
    return await readMaster(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || !create) throw error
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const staged = path + '.' + randomUUID() + '.tmp',
    fd = await open(staged, 'wx', 0o400)
  try {
    try {
      await fd.writeFile(randomBytes(32))
      await fd.sync()
    } finally {
      await fd.close()
    }
    try {
      await link(staged, path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  } finally {
    await rm(staged, { force: true })
  }
  return readMaster(path)
}
