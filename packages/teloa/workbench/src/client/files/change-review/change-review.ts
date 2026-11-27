import { useEffect, useState } from 'react'
import type { ReviewKey } from './locales.ts'

export interface ReviewLabels {
  t: (key: ReviewKey, values?: Record<string, string>) => string
}

export interface ChangedFile {
  path: string
  display: string
  added: number
  deleted: number
  binary?: true
  oversized?: true
}

export interface WorkspaceDiffHunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: string[]
}

export type ChangesDiff = Pick<ChangedFile, 'path' | 'display'> &
  (
    | { kind: 'text'; before: boolean; after: boolean; hunks: WorkspaceDiffHunk[]; coarse: boolean }
    | { kind: 'binary' }
    | { kind: 'oversized' }
  )
export type ChangesDiffState = ChangesDiff | 'missing' | 'error' | 'loading'

/** A reader and its list belong to one execution on the original environment. */
export interface FileReviewSource {
  id: string
  summary: {
    turn: number
    total: number
    added: number
    deleted: number
    files: readonly ChangedFile[]
  }
  read: (index: number, signal: AbortSignal) => Promise<ChangesDiff | null>
}

export function useFileComparison(source: FileReviewSource, index: number) {
  const file = source.summary.files[index]
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{
    source: FileReviewSource
    index: number
    attempt: number
    value: ChangesDiffState
  }>()
  useEffect(() => {
    if (!file) return
    const controller = new AbortController()
    const { path, display } = file
    async function read() {
      let value: ChangesDiffState
      try {
        const diff = await source.read(index, controller.signal)
        if (diff && (diff.path !== path || diff.display !== display))
          throw Error('unexpected_file_comparison')
        value = diff ?? 'missing'
      } catch {
        value = 'error'
      }
      if (!controller.signal.aborted) setResult({ source, index, attempt, value })
    }
    void read()
    return () => controller.abort()
  }, [file, source, index, attempt])
  const state =
    result?.source === source && result.index === index && result.attempt === attempt
      ? result.value
      : undefined
  return { state, retry: () => setAttempt((n) => n + 1) }
}
