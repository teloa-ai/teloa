import { z } from 'zod'

export const diagnosticCopySchema = 'teloa.conversation-diagnostic/v1'
export const diagnosticCopyBytes = 2 * 1024 * 1024
const id = z.uuid(),
  number = z.int().nonnegative(),
  timestamp = z.iso.datetime()
export const diagnosticState = z.enum([
  'queued',
  'accepted',
  'running',
  'waiting',
  'blocked',
  'completed',
  'failed',
  'cancelled',
  'needs-review',
  'unknown',
])
export const diagnosticEventType = z.enum([
  'toolActivity',
  'started',
  'modelAttempt',
  'executionTeam',
  'engineSession',
  'workAnswer',
  'progress',
  'messageCommitted',
  'completed',
  'outputCommitted',
  'cancelled',
  'failed',
  'operationOutcome',
  'fileRef',
  'unknown',
])
export const diagnosticIssue = z.enum([
  'executionLimit',
  'eventLimit',
  'eventGap',
  'awaitingNode',
  'inFlight',
  'needsReview',
  'unknownRecord',
])
export type DiagnosticIssue = z.infer<typeof diagnosticIssue>
export const diagnosticRow = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('manifest'),
    schema: z.literal(diagnosticCopySchema),
    conversationId: id,
    executionId: id.nullable(),
    generatedAt: timestamp,
    source: z.literal('platform-confirmed'),
    platformVersion: z.string().regex(/^[0-9]+\.[0-9]+\.[0-9]+[a-zA-Z0-9.+-]*$/),
    protocolVersion: z.int().positive(),
    from: timestamp.nullable(),
    until: timestamp.nullable(),
  }),
  z.strictObject({
    kind: z.literal('execution'),
    id,
    taskId: id.nullable(),
    nodeId: id,
    environmentId: id,
    nodeConnection: z.enum(['online', 'offline', 'revoked']),
    state: diagnosticState,
    requestedAt: timestamp,
    firstDispatchAt: timestamp.nullable(),
    confirmedThrough: number,
    hasLaterEvents: z.boolean(),
    hasEngineSession: z.boolean(),
    issue: z
      .enum(['historyUnavailable', 'operationUnverified', 'executionFailed', 'needsReview'])
      .nullable(),
  }),
  z.strictObject({
    kind: z.literal('event'),
    executionId: id,
    id,
    sequence: z.int().positive(),
    type: diagnosticEventType,
  }),
  z.strictObject({
    kind: z.literal('summary'),
    schema: z.literal(diagnosticCopySchema),
    executions: number,
    events: number,
    complete: z.boolean(),
    truncated: z.boolean(),
    reasons: z.array(diagnosticIssue).max(diagnosticIssue.options.length),
  }),
])
export type DiagnosticRow = z.infer<typeof diagnosticRow>
export type DiagnosticSelection = { conversationId: string } | { executionId: string }
