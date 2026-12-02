import type {
  TurnReviewPage,
  TurnReviewResult,
  TurnReviewCapture,
  TurnReviewSource,
} from '@teloa/protocol'

export class TurnFileReviews {
  private readonly turns = new Map<
    string,
    { source: TurnReviewSource; files: TurnReviewCapture[]; total: number; expires: NodeJS.Timeout }
  >()
  private remove(executionId: string) {
    const turn = this.turns.get(executionId)
    if (!turn) return
    clearTimeout(turn.expires)
    this.turns.delete(executionId)
  }
  remember(source: TurnReviewSource, files: TurnReviewCapture[], total: number) {
    this.remove(source.executionId)
    if (this.turns.size >= 16) this.remove(this.turns.keys().next().value!)
    const expires = setTimeout(() => this.remove(source.executionId), 30 * 60 * 1000).unref()
    this.turns.set(source.executionId, { source, files, total, expires })
  }
  read(source: TurnReviewSource, page: TurnReviewPage): TurnReviewResult | null {
    const turn = this.turns.get(source.executionId)
    if (
      !turn ||
      turn.source.conversationId !== source.conversationId ||
      turn.source.messageId !== source.messageId
    )
      return null
    if (page.index === undefined)
      return { kind: 'list', files: turn.files.map(({ file }) => file), total: turn.total }
    const file = turn.files[page.index]
    return file ? { kind: 'file', comparison: file.comparison } : null
  }
  close() {
    for (const id of this.turns.keys()) this.remove(id)
  }
}
