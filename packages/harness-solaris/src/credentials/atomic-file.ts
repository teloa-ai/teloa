import { randomBytes } from 'node:crypto'
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'

export type WriteAtomicOptions = Readonly<{
  mode?: number
  dirMode?: number
}>

export type FileLockOptions = Readonly<{
  waitMs?: number
  pollMs?: number
}>

export async function writeFileAtomic(
  filePath: string,
  content: string | Uint8Array,
  options: WriteAtomicOptions = {},
): Promise<void> {
  const mode = options.mode ?? 0o600
  const dirMode = options.dirMode ?? 0o700
  await mkdir(dirname(filePath), { recursive: true, mode: dirMode })
  const tmpPath = `${filePath}.${randomBytes(6).toString('hex')}.tmp`
  const handle = await open(tmpPath, 'wx', mode)
  try {
    await handle.writeFile(content)
    await handle.sync()
  } catch (error) {
    await handle.close().catch(() => {})
    await unlink(tmpPath).catch(() => {})
    throw error
  }
  await handle.close()
  try {
    await rename(tmpPath, filePath)
  } catch (error) {
    await unlink(tmpPath).catch(() => {})
    throw error
  }
}

function isPidAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return code === 'EPERM'
  }
}

async function tryReclaimDeadLock(lockPath: string): Promise<boolean> {
  let raw: string
  try {
    raw = await readFile(lockPath, 'utf8')
  } catch {
    return false
  }
  const firstLine = raw.split('\n')[0]?.trim() ?? ''
  const pid = Number(firstLine)
  if (!Number.isSafeInteger(pid) || pid <= 0 || isPidAlive(pid)) {
    return false
  }
  try {
    await unlink(lockPath)
    return true
  } catch {
    return false
  }
}

export async function withFileLock<T>(
  targetPath: string,
  operation: () => Promise<T>,
  options: FileLockOptions = {},
): Promise<T> {
  const waitMs = options.waitMs ?? 30_000
  const pollMs = Math.max(10, options.pollMs ?? 50)
  const lockPath = `${targetPath}.lock`
  await mkdir(dirname(lockPath), { recursive: true, mode: 0o700 })
  const deadline = Date.now() + waitMs
  const token = `${process.pid}\n${randomBytes(8).toString('hex')}\n`

  for (;;) {
    try {
      const handle = await open(lockPath, 'wx', 0o600)
      try {
        await handle.writeFile(token, 'utf8')
        await handle.sync()
      } finally {
        await handle.close()
      }
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (await tryReclaimDeadLock(lockPath)) continue
      if (Date.now() >= deadline) {
        const timeoutErr = new Error(`Timed out waiting for file lock: ${lockPath}`)
        ;(timeoutErr as NodeJS.ErrnoException).code = 'ELOCKTIMEOUT'
        throw timeoutErr
      }
      await new Promise<void>(resolve => setTimeout(resolve, Math.min(pollMs, Math.max(1, deadline - Date.now()))))
    }
  }

  try {
    return await operation()
  } finally {
    const current = await readFile(lockPath, 'utf8').catch(() => undefined)
    if (current === token) {
      await unlink(lockPath).catch(() => {})
    }
  }
}
