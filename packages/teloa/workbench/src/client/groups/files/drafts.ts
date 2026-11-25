import { useSyncExternalStore } from 'react'
import {
  groupFileIssue,
  groupFileLimit,
  type GroupFileReceipt,
  type SharedGroupFile,
} from '@teloa/protocol'
import { fingerprint } from '../../conversation/attachments/upload.ts'
import { teamRequest, TeamRequestError } from '../../teams-client.ts'

import { groupDraft, replace, subscribe, type DraftItem, type Entry } from './state.ts'

export async function transferGroupFile(
  group: string,
  file: File,
  requestId: string | ((digest: string) => string),
  expectedRevision: number,
  signal: AbortSignal,
) {
  const root = '/api/groups/' + group + '/file-uploads'
  const digest = await fingerprint(file, signal)
  const reserved = await teamRequest<GroupFileReceipt>(
    root,
    'POST',
    {
      requestId: typeof requestId === 'string' ? requestId : requestId(digest),
      name: file.name,
      mediaType: file.type,
      bytes: file.size,
      digest,
      expectedRevision,
    },
    signal,
  )
  if (!reserved.complete) {
    const response = await fetch(root + '/' + reserved.id + '/content', {
      method: 'PUT',
      body: file,
      signal,
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'content-type': 'application/octet-stream' },
    })
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}))
      throw new TeamRequestError(response.status, problem.error ?? 'group_file_upload_failed')
    }
    const receipt: GroupFileReceipt = await response.json()
    if (!receipt.complete || receipt.id !== reserved.id) throw Error('group_file_upload_incomplete')
  }
  return reserved.id
}
async function upload(entry: Entry, group: string, item: DraftItem, revision: number) {
  const controller = new AbortController()
  entry.uploads.set(item.key, controller)
  try {
    const fileId = await transferGroupFile(group, item.file!, item.key, revision, controller.signal)
    if (!controller.signal.aborted)
      replace(
        entry,
        entry.items.map((row) => (row.key === item.key ? { ...row, state: 'ready', fileId } : row)),
      )
  } catch {
    if (!controller.signal.aborted)
      replace(
        entry,
        entry.items.map((row) => (row.key === item.key ? { ...row, state: 'failed' } : row)),
      )
  } finally {
    if (entry.uploads.get(item.key) === controller) entry.uploads.delete(item.key)
  }
}
/** Local files survive in-app navigation within this login and browser tab. */
export function useGroupFileDraft(scope: string, group: string, revision: number) {
  const entry = groupDraft(scope, group)
  const items = useSyncExternalStore(
    (listen) => subscribe(entry, listen),
    () => entry.items,
  )
  function remove(keys: ReadonlySet<string>) {
    for (const key of keys) entry.uploads.get(key)?.abort()
    replace(
      entry,
      entry.items.filter((row) => !keys.has(row.key)),
    )
  }
  return {
    items,
    remove,
    add(files: File[], otherCount: number) {
      let issue: ReturnType<typeof groupFileIssue> | 'tooMany'
      for (const file of files) {
        if (otherCount + entry.items.length >= groupFileLimit) return 'tooMany' as const
        const problem = groupFileIssue(file.name, file.type, file.size)
        if (problem) {
          issue = problem
          continue
        }
        const item: DraftItem = {
          key: crypto.randomUUID(),
          file,
          name: file.name,
          state: 'uploading',
        }
        replace(entry, [...entry.items, item])
        void upload(entry, group, item, revision)
      }
      return issue
    },
    select(file: SharedGroupFile, otherCount: number) {
      if (entry.items.some((item) => item.fileId === file.id)) return
      if (otherCount + entry.items.length >= groupFileLimit) return 'tooMany' as const
      replace(entry, [
        ...entry.items,
        { key: crypto.randomUUID(), name: file.name, fileId: file.id, state: 'ready' },
      ])
    },
    retry(key: string) {
      const previous = entry.items.find((row) => row.key === key)
      if (!previous?.file || previous.state !== 'failed') return
      const item = { ...previous, state: 'uploading' as const }
      replace(
        entry,
        entry.items.map((row) => (row.key === key ? item : row)),
      )
      void upload(entry, group, item, revision)
    },
  }
}
