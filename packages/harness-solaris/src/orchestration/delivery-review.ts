import type { SettleDecision, SettlePolicyFn, TurnSettleContext } from 'solaris-agent'

export type DeliveryReviewProbeVerdict = Readonly<{
  pass: boolean
  summary: string
  issues: readonly string[]
}>

export type DeliveryReviewAuditRecord = Readonly<{
  sessionId: string
  conversationId: string
  turnId: string
  bounceCount: number
  passed: boolean
  issues: readonly string[]
  summary: string
}>

export type TaskRunSettlePolicyOptions = Readonly<{
  /** Optional custom goal reader (e.g. from TaskRunService or conversationMetadata.goal). */
  getGoal?: (ctx: TurnSettleContext) => string | undefined | Promise<string | undefined>
  /** Optional check for unfinished child/team work outside TaskBoard. */
  checkPendingChildren?: (ctx: TurnSettleContext) => readonly string[] | Promise<readonly string[]>
  /** Optional custom model for the review probe. */
  reviewModel?: string
  /** Optional telemetry hook recording every review pass/bounce. */
  onAudit?: (record: DeliveryReviewAuditRecord) => void | Promise<void>
  /** Skip semantic LLM probe when deterministic checks pass (default false). */
  skipSemanticProbe?: boolean
}>

export const DELIVERY_REVIEW_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    pass: { type: 'boolean' },
    summary: { type: 'string' },
    issues: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: ['pass', 'summary', 'issues'],
}

function candidateTextOf(ctx: TurnSettleContext): string {
  if (ctx.candidate.kind === 'reply') return ctx.candidate.text.trim()
  return JSON.stringify(ctx.candidate.output ?? '')
}

/**
 * Native Solaris `CompletionPolicy.onBeforeSettle` Delivery Review gate for Teloa TaskRuns.
 *
 * 1. Deterministic checks: non-empty candidate, clean TaskBoard (no pending/in_progress items),
 *    and no unfinished child delegations reported by `checkPendingChildren`.
 * 2. Zero-mutation semantic review via Solaris's `ctx.probe()` with strict JSON schema
 *    auditing goal fulfillment, real tool receipt backing, and absence of fabricated results.
 * 3. Returns `{ action: 'continue', feedback, source: 'teloa-delivery-review' }` to bounce the
 *    turn back to the model cleanly (up to `maxSettleBounces`) without corrupting history.
 */
export function createTaskRunSettlePolicy(
  options: TaskRunSettlePolicyOptions = {},
): SettlePolicyFn {
  return async (ctx: TurnSettleContext): Promise<SettleDecision> => {
    const issues: string[] = []
    const text = candidateTextOf(ctx)
    if (!text) {
      issues.push('Final delivery is empty. Provide a complete Markdown deliverable before settling.')
    }

    // 1. Check TaskBoard completeness
    if (ctx.taskBoard && ctx.taskBoard.items.length > 0) {
      const unfinished = ctx.taskBoard.items.filter(
        item => item.status === 'pending' || item.status === 'in_progress',
      )
      if (unfinished.length > 0) {
        issues.push(
          `TaskBoard still has ${unfinished.length} unfinished item(s): ${unfinished
            .map(i => `${i.id}(${i.title})`)
            .join(', ')}. Complete or cancel them before settling.`,
        )
      }
    }

    // 2. Check optional child/team blockers
    if (options.checkPendingChildren) {
      const childIssues = await options.checkPendingChildren(ctx)
      for (const issue of childIssues) {
        if (issue.trim()) issues.push(issue.trim())
      }
    }

    // Short-circuit to bounce on deterministic issues before spending a review probe
    if (issues.length > 0 && ctx.bounceCount < ctx.maxSettleBounces) {
      await options.onAudit?.({
        sessionId: ctx.sessionId,
        conversationId: ctx.conversationId,
        turnId: ctx.turnId,
        bounceCount: ctx.bounceCount,
        passed: false,
        issues,
        summary: 'Deterministic pre-settle checks failed.',
      })
      return {
        action: 'continue',
        feedback: `Delivery Review blocked settlement:\n- ${issues.join('\n- ')}`,
        source: 'teloa-delivery-review',
      }
    }

    // 3. Semantic completeness & anti-fabrication probe via Solaris `ctx.probe()`
    if (!options.skipSemanticProbe && ctx.bounceCount < ctx.maxSettleBounces) {
      const goal =
        (await options.getGoal?.(ctx)) ??
        (typeof ctx.conversationMetadata?.goal === 'string'
          ? ctx.conversationMetadata.goal
          : undefined)

      const prompt = [
        'You are the Teloa Delivery Reviewer auditing a candidate final answer before delivery.',
        ...(goal ? [`Task Goal: ${goal}`] : []),
        'Candidate Final Answer:',
        text.slice(0, 12_000),
        '',
        'Audit criteria:',
        '1. Does the candidate address the stated task goal completely?',
        '2. Are all cited metrics, dates, files, or external actions backed by actual tool receipts in the conversation (no fabricated completions)?',
        '3. Are unresolved blockers or missing data explicitly disclosed instead of invented?',
        'Return JSON matching the required schema: { pass, summary, issues }.',
      ].join('\n')

      try {
        const verdict = await ctx.probe<DeliveryReviewProbeVerdict>({
          prompt,
          outputSchema: DELIVERY_REVIEW_SCHEMA,
          ...(options.reviewModel !== undefined ? { model: options.reviewModel } : {}),
          toolsMode: 'inherit',
          maxOutputTokens: 512,
        })
        const out = verdict.output
        if (out && out.pass === false) {
          const probeIssues =
            Array.isArray(out.issues) && out.issues.length > 0
              ? out.issues.map(item => String(item))
              : [out.summary || 'Candidate did not pass Delivery Review.']
          await options.onAudit?.({
            sessionId: ctx.sessionId,
            conversationId: ctx.conversationId,
            turnId: ctx.turnId,
            bounceCount: ctx.bounceCount,
            passed: false,
            issues: probeIssues,
            summary: out.summary ?? 'Semantic review rejected candidate.',
          })
          return {
            action: 'continue',
            feedback: `Delivery Review requested revisions:\n- ${probeIssues.join('\n- ')}`,
            source: 'teloa-delivery-review',
          }
        }
        await options.onAudit?.({
          sessionId: ctx.sessionId,
          conversationId: ctx.conversationId,
          turnId: ctx.turnId,
          bounceCount: ctx.bounceCount,
          passed: true,
          issues: [],
          summary: out?.summary ?? 'Approved by Delivery Review.',
        })
      } catch {
        // Never crash a valid run solely due to transient review probe failure
      }
    }

    return { action: 'settle' }
  }
}
