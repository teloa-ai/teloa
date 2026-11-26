import { chmod, lstat, mkdir, realpath } from 'node:fs/promises'
import type { Server } from 'node:http'
import { isAbsolute, join, relative, sep } from 'node:path'

function separate(a: string, b: string) {
  const path = relative(a, b)
  return path === '..' || path.startsWith('..' + sep)
}

/** Only the local socket directory is shared with the team environment. */
export async function skillSocketPath(directory: string, socketDirectory: string, name: string) {
  if (!isAbsolute(directory) || !isAbsolute(socketDirectory) || !process.getuid)
    throw Error('Specify absolute private state and socket directories on a Unix host')
  await mkdir(socketDirectory, { recursive: true, mode: 0o750 })
  const storage = await realpath(directory),
    ipc = await realpath(socketDirectory)
  const parent = await lstat(socketDirectory)
  if (
    !separate(storage, ipc) ||
    !separate(ipc, storage) ||
    !parent.isDirectory() ||
    parent.uid !== process.getuid() ||
    (parent.mode & 0o022) !== 0
  )
    throw Error('The socket needs a separate operator-owned directory')
  const path = join(ipc, name)
  if (Buffer.byteLength(path) > (process.platform === 'darwin' ? 103 : 107))
    throw Error('Use a shorter local socket directory')
  return path
}

export async function listenOnSkillSocket(server: Server, path: string) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, () => {
      server.off('error', reject)
      resolve()
    })
  })
  await chmod(path, 0o660)
}
