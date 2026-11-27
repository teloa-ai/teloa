import { lstatSync, mkdirSync } from 'node:fs'

/** The team can access the IPC directory. Only the executor's account owns its state. */
export function privateStateDirectory(directory: string, create: boolean) {
  if (create) mkdirSync(directory, { recursive: true, mode: 0o700 })
  const parent = lstatSync(directory)
  const uid = process.getuid?.()
  if (
    !parent.isDirectory() ||
    (uid !== undefined && (parent.uid !== uid || (parent.mode & 0o077) !== 0))
  )
    throw new Error('The executor needs its own private state directory')
}
