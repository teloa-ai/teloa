import { useState } from 'react'
import '../../../packages/teloa/workbench/src/client/conversation/design-platform.css'
import { renderReview } from '../team-editions/review-renderer.tsx'
import { ChangedFiles } from '../../../packages/teloa/workbench/src/client/files/change-review/ChangedFiles.tsx'
import { ReviewTab } from '../../../packages/teloa/workbench/src/client/files/change-review/ReviewTab.tsx'
import { renderedHunks } from '../../../packages/teloa/workbench/src/client/files/change-review/FileDiff.tsx'
import { zh } from '../../../packages/teloa/workbench/src/client/files/change-review/locales.ts'
import type {
  ChangesDiff,
  FileReviewSource,
  ReviewLabels,
} from '../../../packages/teloa/workbench/src/client/files/change-review/change-review.ts'

const labels: ReviewLabels['t'] = (key, values) =>
  zh[key].replace(/\{(\w+)\}/g, (whole, name: string) => values?.[name] ?? whole)
const reads: string[] = []
const opened: string[] = []
let held: { resolve: () => void; signal: AbortSignal } | undefined
let nextReply: 'normal' | 'hold' | 'wrong-file' = 'normal'

function makeSource(id: string): FileReviewSource {
  const files = [
    'entry.ts',
    'config.txt',
    'chart.png',
    'large.log',
    'removed.txt',
    'fresh.txt',
  ].map((display, index) => ({
    path: '/sample/' + display,
    display,
    added: index === 2 || index === 3 || index === 4 ? 0 : 1,
    deleted: index === 2 || index === 3 || index === 5 ? 0 : 1,
    ...(index === 2 ? { binary: true as const } : {}),
    ...(index === 3 ? { oversized: true as const } : {}),
  }))
  return {
    id,
    summary: { turn: 1, total: files.length, added: 3, deleted: 3, files },
    async read(index, signal) {
      reads.push(id + ':' + index)
      const file = files[index]!
      const mode = nextReply
      nextReply = 'normal'
      if (mode === 'hold')
        await new Promise<void>((resolve) => {
          held = { signal, resolve }
        })
      const identity = {
        path: mode === 'wrong-file' ? '/unrelated/file' : file.path,
        display: file.display,
      }
      if (file.binary) return { ...identity, kind: 'binary' }
      if (file.oversized) return { ...identity, kind: 'oversized' }
      const lines = [
        ...(file.deleted ? ['-const value = "before-' + id + '"'] : []),
        ...(file.added ? ['+const value = "after-' + id + '"'] : []),
      ]
      return {
        ...identity,
        kind: 'text',
        before: index !== 5,
        after: index !== 4,
        coarse: false,
        hunks: [{ oldStart: 1, oldLines: file.deleted, newStart: 1, newLines: file.added, lines }],
      } satisfies ChangesDiff
    },
  }
}

function Sample({ source, initial }: { source: FileReviewSource; initial: number | null }) {
  const [selected, select] = useState(initial)
  return (
    <main>
      <ChangedFiles source={source} openReview={select} t={labels} />
      {selected !== null && (
        <ReviewTab
          source={source}
          selected={selected}
          select={select}
          t={labels}
          openFile={(file) => opened.push(source.id + ':' + file.path)}
        />
      )}
    </main>
  )
}
function display(id: string, initial: number | null = null) {
  renderReview(<Sample key={id} source={makeSource(id)} initial={initial} />)
}
Object.assign(globalThis, {
  fileReviewSample: {
    display,
    reads,
    opened,
    next: (mode: typeof nextReply) => {
      nextReply = mode
    },
    held: () => held?.signal.aborted ?? null,
    release: () => held?.resolve(),
    renderedLimit: () => {
      const lines = Array.from({ length: 5100 }, () => '+line')
      const result = renderedHunks([
        { oldStart: 1, newStart: 1, oldLines: 0, newLines: lines.length, lines },
      ])
      return [result.truncated, result.hunks[0]?.lines.length]
    },
  },
})
display('first')
