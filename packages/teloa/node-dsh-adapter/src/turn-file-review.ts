import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-workspace-changes'
import { turnReviewCapture, type TurnReviewCapture } from '@teloa/protocol'
import { controlLimit } from '@teloa/protocol/node'

export function observeFileReview(
  ctx: Context,
  emit: (sessionId: string, files: TurnReviewCapture[], total: number) => void,
) {
  ctx.inject(['workspaceChanges'], (scope) => {
    const records = new WeakMap<object, { turn: number; seq: number }>()
    scope.on('session/event', (session, event) => {
      if (event.type === 'workspace/changes' && !session.header.parentSession)
        records.set(session, { seq: event.seq, turn: event.data.turn })
    })
    scope.on('agent/turn-stopping', async ({ agent, turn, signal }) => {
      const session = agent.session,
        record = records.get(session)
      if (!record || record.turn !== turn) return
      const summary = scope.workspaceChanges.summary(session.id, record.seq)
      if (!summary) return
      const files: TurnReviewCapture[] = []
      for (const [index, file] of summary.files.entries()) {
        if (signal.aborted) return
        let diff = await scope.workspaceChanges
          .diff(session.id, record.seq, index, signal)
          .catch(() => undefined)
        if (!diff) continue
        // A single comparison must fit a control frame including the checked source and request envelope.
        if (Buffer.byteLength(JSON.stringify(diff)) > controlLimit - 1024) {
          diff = { path: file.path, display: file.display, kind: 'oversized' }
        }
        const path = resolve(summary.cwd, file.path)
        const capture = turnReviewCapture.safeParse({
          file: { ...file, path, ...(diff.kind === 'oversized' && { oversized: true }) },
          comparison: { ...diff, path },
        })
        if (capture.success) files.push(capture.data)
      }
      while (Buffer.byteLength(JSON.stringify(files.map(({ file }) => file))) > controlLimit - 1024)
        files.pop()
      emit(session.id, files, summary.total)
    })
  })
}
