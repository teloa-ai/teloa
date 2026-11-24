import { useState } from 'react'
import type { DraftFile } from './draft-files.ts'
import { useFileDraft } from './draft-files.ts'
import type { ComposerAttachmentsProps } from './types.ts'
import { uploadDraftFile } from './upload.ts'

export function useMessageFiles(
  scope: string,
  id: string | undefined,
  report: (reason: unknown) => void,
) {
  const fileDraft = useFileDraft(scope, id)
  const [progress, setProgress] = useState<{
    conversation: string
    files: ComposerAttachmentsProps['uploads']
  }>({ conversation: '', files: {} })
  const status = (file: string, state: ComposerAttachmentsProps['uploads'][string]) => {
    if (id)
      setProgress((prev) => ({
        conversation: id,
        files: { ...(prev.conversation === id ? prev.files : {}), [file]: state },
      }))
  }
  const stage = async (item: DraftFile) => {
    if (!id || !fileDraft.signal) throw Error('conversation_not_found')
    const uploading = (loaded: number) =>
      status(item.id, { status: 'uploading', loaded, total: item.file.size })
    uploading(0)
    try {
      const ticket = await uploadDraftFile(id, item, fileDraft.signal, uploading)
      status(item.id, { status: 'ready' })
      return ticket
    } catch (reason) {
      status(item.id, { status: 'error' })
      throw reason
    }
  }
  return {
    fileDraft,
    fileProgress: progress.conversation === id ? progress.files : {},
    addFiles: async (files: readonly File[]) => {
      try {
        await fileDraft.add(files)
      } catch (reason) {
        report(reason)
      }
    },
    retryFile: async (file: string) => {
      const item = fileDraft.files.find((v) => v.id === file)
      if (item)
        try {
          await stage(item)
        } catch (reason) {
          report(reason)
        }
    },
    tickets: async () => {
      await fileDraft.persisted()
      const ids: string[] = []
      for (const item of fileDraft.files) ids.push(await stage(item))
      return ids
    },
  }
}
