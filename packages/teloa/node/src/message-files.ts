import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import type { CommandAttachment } from '@teloa/protocol/node'
import type { NodeTransfers } from './transfers.ts'

export async function receiveMessageFiles(
  transfers: NodeTransfers,
  executionId: string,
  messageId: string,
  files: CommandAttachment[],
  signal: AbortSignal,
) {
  const directory = await mkdtemp(join(tmpdir(), 'teloa-message-'))
  const close = () => rm(directory, { recursive: true, force: true })
  try {
    const paths: { id: string; messageId: string; title: string; path: string }[] = []
    for (const { name, ...file } of files) {
      const suffix = extname(name).toLowerCase()
      const path = join(directory, file.id + (/^\.[a-z0-9]{1,12}$/u.test(suffix) ? suffix : ''))
      await transfers.requestToFile(executionId, file, path, signal)
      paths.push({ id: file.id, messageId, title: name, path })
    }
    return { paths, close }
  } catch (error) {
    await close()
    throw error
  }
}
