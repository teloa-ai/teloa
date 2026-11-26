import { z } from 'zod'
import { posix, win32 } from 'node:path'
import { environmentPath } from '../workbench/environments.ts'
import {
  workingFileInfo,
  workingFileQuery,
  type WorkingFileInfo,
} from '../workbench/working-files.ts'
import { canonicalJson } from './operation.ts'
import { sha256 } from './files.ts'
import type { Binding } from './wire.ts'

export const officePdfCapability = 'working-file-office-pdf-v1'
export const officeReadTimeoutMs = 75000
export const exactFilePathCapability = 'working-file-exact-path-v1'
export const replyWorkingFilesCapability = 'conversation-working-files-v1'
export const workingFileCapability = 'working-file-reads-v1'

/** Validate the spelling returned by the original Node, independent of the platform OS. */
export function isCanonicalWorkingFile(directory: string, path: string) {
  const api = directory.startsWith('/') ? posix : win32
  const root = api.parse(path).root
  return (
    environmentPath.safeParse(path).success &&
    api.isAbsolute(path) &&
    (api === posix || root.length > 1) &&
    api.normalize(path) === path &&
    !path.endsWith(api.sep)
  )
}
export const workingFileRead = z.strictObject({
  type: z.literal('readWorkingFile'),
  id: z.uuid(),
  query: workingFileQuery,
  transport: z.enum(['upload', 'download']),
  expires: z.int().positive(),
  proof: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
})
export const workingFileStatus = z.strictObject({
  type: z.literal('workingFileStatus'),
  id: z.uuid(),
  status: z.enum([
    'ready',
    'working_file_unavailable',
    'working_file_changed',
    'office_preview_unavailable',
    'office_preview_too_large',
    'office_preview_invalid',
    'office_preview_failed',
    'office_preview_timeout',
    'file_range_invalid',
    'file_read_busy',
    'file_transfer_unavailable',
  ]),
})
export type WorkingFileRead = z.infer<typeof workingFileRead>
export type WorkingFileStatus = z.infer<typeof workingFileStatus>
export const workingFilePath = (id: string) => '/node/working-files/' + id
export function workingFileRequestDigest(
  binding: Binding,
  request: Omit<WorkingFileRead, 'proof'>,
) {
  return sha256(
    canonicalJson({
      binding,
      id: request.id,
      query: request.query,
      transport: request.transport,
      expires: request.expires,
    }),
  )
}
export function fileInfoHeader(info: WorkingFileInfo) {
  return Buffer.from(canonicalJson(info)).toString('base64url')
}
export function parseFileInfo(header: string) {
  return workingFileInfo.parse(JSON.parse(Buffer.from(header, 'base64url').toString('utf8')))
}
