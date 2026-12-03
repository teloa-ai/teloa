import {
  contextInspectionVersion,
  conversationActivityVersion,
  contextReadQuery,
  contextReadReply,
} from './context-inspection.ts'
import {
  privateFileDetailProtocolVersion,
  shellDetailProtocolVersion,
  shellDetailQuery,
  shellDetailReply,
} from './shell-detail.ts'
import { employeeLocalMcpProtocolVersion } from './local-mcp-employee.ts'
import {
  dialogueMaterialRequest,
  dialogueMilestoneRequest,
  taskToolRequest,
  workMaterialRequest,
  mcpCheckInputRequest,
  operationInputRequest,
  privateInputRequest,
  privateInputUnavailable,
} from './private-input-wire.ts'
import { bindingSchema, publicKeyText, type Binding } from './binding.ts'
export {
  bindingSchema,
  publicKeyText,
  pairingSchema,
  type Binding,
  type Pairing,
} from './binding.ts'
import { skillAuthorityQuery, skillAuthorityResponse } from './skill-permit.ts'
import {
  skillHostQueryFrame,
  skillHostStatusFrame,
  skillHostStatusProtocolVersion,
} from './skill-host-status.ts'
import { reversePartRequest, reversePartResult } from './file-parts.ts'
import { z } from 'zod'
import { applicationCliProtocolVersion, cliEnvironmentProtocolVersion } from './cli-authority.ts'
import { maxMessageFiles } from '../workbench/message-files.ts'
import { executionTeamSnapshot } from '../workbench/execution-team.ts'
import { toolActivity } from '../workbench/tool-activity.ts'
import { environmentPath } from '../workbench/environments.ts'
import { nodeComponents } from '../workbench/components.ts'
import { localModelQuery, localModelResponse } from './local-models.ts'
import { pluginInventoryQuery, pluginInventoryReply } from './plugin-inventory.ts'
import { presetDocumentQuery, presetDocumentResponse } from './assistant-presets.ts'
import {
  continuationQuery,
  continuationResponse,
  continuationSource,
  continuationProtocolVersion,
  manualContinuationProtocolVersion,
  engineSessionId,
} from './continuation.ts'
import { workingFileRead, workingFileStatus } from './working-files.ts'
import { speechOffer, speechReply, cancelSpeech } from './voice.ts'
import {
  terminalOffer,
  terminalNotice,
  closeTerminal,
  terminalQuoteCheck,
  terminalQuoteResult,
} from './terminals.ts'
import {
  collectionInputRequest,
  collectionNotice,
  collectionResultReady,
  collectionResultReceived,
} from './collection.ts'
import { mcpDiscoveryNotice, mcpInventoryReady, mcpInventoryReceived } from './mcp.ts'
import {
  catalogStart,
  catalogProgress,
  catalogTransfer,
  localMcpCatalogProtocolVersion,
} from './local-mcp-catalog.ts'
import { modelBackoff } from '../models/index.ts'
import {
  skillApplicationProtocolVersion,
  skillHttpApplicationProtocolVersion,
  skillLocalApplicationProtocolVersion,
  skillMcpReceiptProtocolVersion,
} from './skill-application.ts'
import { modelAttempt } from './model-attempts.ts'
import { workspaceOnline, directoryRequest, directoryResult, executionPlace } from './workspaces.ts'
import { workAnswer, turnUsage, turnMeter } from './team-work.ts'
import { toolIdentity } from '../workbench/background.ts'
import {
  fileOfferSchema,
  fileGrantSchema,
  fileReadSchema,
  fileReceiptSchema,
  fileRefSchema,
  referencedEventSchema,
} from './files.ts'

import { turnReviewProtocolVersion, turnReviewQuery, turnReviewReply } from './turn-file-review.ts'

import { desktopHostOnline, desktopHostProtocolVersion } from './desktop-open.ts'

export const controlPath = '/node/control'
export const controlLimit = 64 * 1024
export const toolActivityProtocolVersion = 5
export const privateCapabilitiesProtocolVersion = 7
export const savedMaterialProtocolVersion = 12
export const projectRetrospectiveProtocolVersion = 14
export const projectDialogReceiptProtocolVersion = 19
export const protocolVersion = conversationActivityVersion
export const platformProtocolHeader = 'x-teloa-node-protocol'
export const supportedProtocolVersions = [
  protocolVersion,
  contextInspectionVersion,
  desktopHostProtocolVersion,
  turnReviewProtocolVersion,
  privateFileDetailProtocolVersion,
  projectDialogReceiptProtocolVersion,
  skillMcpReceiptProtocolVersion,
  skillLocalApplicationProtocolVersion,
  skillHttpApplicationProtocolVersion,
  skillApplicationProtocolVersion,
  projectRetrospectiveProtocolVersion,
  shellDetailProtocolVersion,
  savedMaterialProtocolVersion,
  manualContinuationProtocolVersion,
  continuationProtocolVersion,
  employeeLocalMcpProtocolVersion,
  localMcpCatalogProtocolVersion,
  privateCapabilitiesProtocolVersion,
  cliEnvironmentProtocolVersion,
  toolActivityProtocolVersion,
  applicationCliProtocolVersion,
  skillHostStatusProtocolVersion,
  2,
  1,
] as const
// Earlier peers accept at most eight version numbers. The HTTP hint selects a compatible
// offer window; only the signed hello and challenge select the actual protocol.
export function offeredProtocolVersions(platformHint: unknown) {
  const modern =
    typeof platformHint === 'string' &&
    /^[0-9]{1,6}$/.test(platformHint) &&
    Number(platformHint) >= employeeLocalMcpProtocolVersion
  return modern
    ? supportedProtocolVersions.filter((v) => v <= Number(platformHint)).slice(0, 8)
    : supportedProtocolVersions.filter((v) => v <= localMcpCatalogProtocolVersion)
}
export function negotiateProtocolVersion(offered: readonly number[]) {
  return supportedProtocolVersions.find((version) => offered.includes(version))
}
export const conversationAttachmentsCapability = 'conversation-attachments-v1'
export const chatCapability = 'assistant-chat'
export const questionCapability = 'private-question-v1'
export const questionModelCapability = 'private-question-model-v1'
export const composerCommandCapability = 'private-composer-commands-v1'
export const assistantCreatorCapability = 'assistant-creator-v1'
export const modelAttemptsCapability = 'model-attempts-v1'
export const executionTeamCapability = 'execution-team-v1'
export const componentReportCapability = 'component-report-v1'
export { engineSessionId }
export const operationCapability = 'approved-tool'
export const teamActionCapability = 'team-application'
export const stopTeamWorkCapability = 'stop-assigned-work'
const id = z.uuid()
const nonce = publicKeyText
const signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/u)
const capabilities = z
  .array(z.string().regex(/^[a-z0-9-]{1,64}$/u))
  .max(40)
  .refine((list) => new Set(list).size === list.length)
const hello = z.strictObject({
  type: z.literal('hello'),
  nodeId: id,
  nonce,
  versions: z.array(z.int().positive()).min(1).max(8),
  capabilities,
})
const challenge = z.strictObject({
  type: z.literal('ready'),
  step: z.literal('challenge'),
  binding: bindingSchema,
  nonce,
  version: z.literal(supportedProtocolVersions),
  capabilities,
  signature,
})
const proof = z.strictObject({ type: z.literal('ready'), step: z.literal('proof'), signature })
const accepted = z.strictObject({ type: z.literal('ready'), step: z.literal('accepted') })

export type Hello = z.infer<typeof hello>
export type Challenge = z.infer<typeof challenge>

const commandAttachment = fileRefSchema.extend({ name: z.string().min(1).max(200) })
export type CommandAttachment = z.infer<typeof commandAttachment>
const command = z.strictObject({
  composerCommand: z.literal(true).optional(),
  type: z.literal('command'),
  commandId: id,
  executionId: id,
  attachments: z.array(commandAttachment).min(1).max(maxMessageFiles).optional(),
  modelBackoff: modelBackoff.optional(),
  questionOnly: z.literal(true).optional(),
  continueFrom: continuationSource.optional(),
  reportWorkingFiles: z.literal(true).optional(),
  reviewFiles: z.literal(true).optional(),
  reportExecutionTeam: z.literal(true).optional(),
  reportToolActivity: z.literal(true).optional(),
  reportCapabilityObservation: z.literal(true).optional(),
  reportSavedMaterial: z.literal(true).optional(),
  reportProjectReceipts: z.literal(true).optional(),
  place: executionPlace.optional(),
  binding: bindingSchema,
  action: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('start'),
      assistantMode: z.literal('creator').optional(),
      conversationId: id,
      inputMessageId: id,
      replyMessageId: id,
      modelAccountId: id.optional(),
      text: z.string().min(1),
    }),
    z.strictObject({
      kind: z.literal('employeeDialogue'),
      conversationId: id,
      inputMessageId: id,
      replyMessageId: id,
      employeeId: id,
      modelAccountId: id,
    }),
    z.strictObject({ kind: z.literal('cancel') }),
    z.strictObject({
      kind: z.literal('assistantReport'),
      taskId: id,
      purpose: z.literal('submit'),
    }),
    z.strictObject({
      kind: z.literal('teamWork'),
      taskId: id,
      purpose: z.enum(['submit', 'review']),
    }),
    z.strictObject({
      kind: z.literal('startWithFile'),
      assistantMode: z.literal('creator').optional(),
      conversationId: id,
      inputMessageId: id,
      replyMessageId: id,
      modelAccountId: id.optional(),
      file: fileRefSchema,
    }),
    z.strictObject({
      kind: z.literal('prepareOperation'),
      route: z.enum(['team', 'team-mcp']).optional(),
      operationId: id,
      digest: z.string().regex(/^[0-9a-f]{64}$/),
    }),
  ]),
})
export type ExecutionCommand = z.infer<typeof command>

export function canReviewTurnFiles(command: ExecutionCommand) {
  return (
    !!command.place &&
    command.binding.teamId === null &&
    !command.questionOnly &&
    !command.continueFrom &&
    (command.action.kind === 'start' || command.action.kind === 'startWithFile') &&
    !command.action.assistantMode
  )
}

export function canReportSavedMaterial(command: ExecutionCommand) {
  return (
    !!command.reportToolActivity &&
    !command.questionOnly &&
    command.binding.teamId !== null &&
    command.action.kind === 'employeeDialogue'
  )
}

export const canReportProjectReceipts = canReportSavedMaterial

export function canReportPrivateCapabilities(command: ExecutionCommand) {
  return (
    !!command.reportToolActivity &&
    !!command.place &&
    command.binding.teamId === null &&
    !command.questionOnly &&
    (command.action.kind === 'start' || command.action.kind === 'startWithFile')
  )
}

export function canReportChatTools(command: ExecutionCommand) {
  return (
    !command.questionOnly &&
    (command.action.kind === 'start' ||
      command.action.kind === 'startWithFile' ||
      command.action.kind === 'employeeDialogue')
  )
}

export function canReportExecutionTeam(command: ExecutionCommand) {
  return (
    !command.questionOnly &&
    command.action.kind !== 'prepareOperation' &&
    command.action.kind !== 'cancel'
  )
}

const event = z.strictObject({
  type: z.literal('event'),
  executionId: id,
  eventId: id,
  seq: z.int().positive(),
  data: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('started') }),
    z.strictObject({ kind: z.literal('modelAttempt'), attempt: modelAttempt }),
    z.strictObject({ kind: z.literal('executionTeam'), view: executionTeamSnapshot }),
    z.strictObject({ kind: z.literal('toolActivity'), call: toolActivity }),
    z.strictObject({ kind: z.literal('engineSession'), sessionId: engineSessionId }),
    z.strictObject({
      kind: z.literal('workAnswer'),
      answer: workAnswer,
      usage: turnUsage.nullable(),
      meter: turnMeter.optional(),
    }),
    z.strictObject({ kind: z.literal('progress'), summary: z.string().max(2048) }),
    z.strictObject({
      kind: z.literal('messageCommitted'),
      messageId: id,
      text: z.string(),
      workingFiles: z.array(environmentPath).nonempty().optional(),
    }),
    z.strictObject({ kind: z.literal('completed') }),
    z.strictObject({ kind: z.literal('outputCommitted'), file: fileRefSchema }),
    z.strictObject({
      kind: z.literal('cancelled'),
      meter: turnMeter.optional(),
      usage: turnUsage.nullable().optional(),
    }),
    z.strictObject({
      kind: z.literal('failed'),
      meter: turnMeter.optional(),
      usage: turnUsage.nullable().optional(),
      reason: z.string().min(1).max(512),
      details: z.json().optional(),
    }),
    z.strictObject({
      kind: z.literal('operationOutcome'),
      operationId: id,
      digest: z.string().regex(/^[0-9a-f]{64}$/),
      result: z.discriminatedUnion('status', [
        z.strictObject({ status: z.literal('confirmed'), receipt: z.string().min(1).max(2048) }),
        z.strictObject({ status: z.literal('unverified'), reason: z.string().min(1).max(512) }),
      ]),
    }),
  ]),
})
export type PersistentEvent = z.infer<typeof event>
export const executionEventData = event.shape.data
const delta = z.strictObject({
  type: z.literal('messageDelta'),
  executionId: id,
  messageId: id,
  text: z.string(),
  reset: z.boolean().optional(),
})
const ack = z.strictObject({
  type: z.literal('ack'),
  executionId: id,
  commandId: id,
  status: z.enum(['accepted', 'duplicate', 'rejected']),
})
const received = z.strictObject({
  type: z.literal('received'),
  executionId: id,
  through: z.int().nonnegative(),
})
const reconcile = z.strictObject({
  type: z.literal('reconcile'),
  executionId: id,
  through: z.int().nonnegative(),
})
const snapshot = z.strictObject({
  type: z.literal('snapshot'),
  executionId: id,
  state: z.enum(['unknown', 'accepted', 'running', 'finished', 'needs-review']),
  lastSeq: z.int().nonnegative(),
})
const controlFrame = z.union([
  z.strictObject({ type: z.literal('componentReport'), components: nodeComponents }),
  desktopHostOnline,
  speechOffer,
  speechReply,
  cancelSpeech,
  terminalOffer,
  terminalNotice,
  closeTerminal,
  terminalQuoteCheck,
  terminalQuoteResult,
  workspaceOnline,
  directoryRequest,
  localModelQuery,
  localModelResponse,
  pluginInventoryQuery,
  pluginInventoryReply,
  presetDocumentQuery,
  presetDocumentResponse,
  turnReviewQuery,
  turnReviewReply,
  shellDetailQuery,
  shellDetailReply,
  contextReadQuery,
  contextReadReply,
  continuationQuery,
  continuationResponse,
  directoryResult,
  workingFileRead,
  workingFileStatus,
  z.strictObject({ type: z.literal('stopAssignedWork'), executionId: id }),
  collectionNotice,
  collectionInputRequest,
  collectionResultReady,
  collectionResultReceived,
  mcpDiscoveryNotice,
  mcpInventoryReady,
  mcpInventoryReceived,
  catalogStart,
  catalogProgress,
  catalogTransfer,
  fileOfferSchema,
  fileReadSchema,
  fileGrantSchema,
  fileReceiptSchema,
  reversePartRequest,
  reversePartResult,
  privateInputRequest,
  taskToolRequest,
  operationInputRequest,
  mcpCheckInputRequest,
  dialogueMaterialRequest,
  dialogueMilestoneRequest,
  workMaterialRequest,
  privateInputUnavailable,
  skillAuthorityQuery,
  skillAuthorityResponse,
  skillHostQueryFrame,
  skillHostStatusFrame,
  referencedEventSchema,
  z.strictObject({
    type: z.literal('fileProblem'),
    executionId: id,
    fileId: id,
    reason: z.enum(['file_unavailable', 'file_rejected', 'file_quota']),
  }),
  hello,
  challenge,
  proof,
  accepted,
  command,
  ack,
  event,
  delta,
  received,
  reconcile,
  snapshot,
  z.strictObject({
    type: z.literal('operationCheck'),
    executionId: id,
    operationId: id,
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    contentDigest: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  }),
  z.strictObject({
    type: z.literal('operationPermit'),
    mode: z.enum(['write', 'inspect']),
    executionId: id,
    operationId: id,
    grantId: id,
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    identity: toolIdentity,
    parameters: z.record(z.string(), z.json()),
  }),
  z.strictObject({ type: z.literal('operationDenied'), executionId: id, operationId: id }),
  z.strictObject({
    type: z.literal('operationContent'),
    executionId: id,
    operationId: id,
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    file: fileRefSchema,
  }),
  z.strictObject({
    type: z.literal('operationPermitRef'),
    mode: z.enum(['write', 'inspect']),
    executionId: id,
    operationId: id,
    grantId: id,
    identity: toolIdentity,
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    file: fileRefSchema,
  }),
])
export type ControlFrame = z.infer<typeof controlFrame>

export class ControlError extends Error {
  readonly closeCode: number
  constructor(message: string, closeCode = 1008) {
    super(message)
    this.closeCode = closeCode
  }
}

export function encodeControl(frame: ControlFrame): string {
  const encoded = JSON.stringify(controlFrame.parse(frame))
  if (Buffer.byteLength(encoded) > controlLimit) throw new ControlError('control_too_large', 1009)
  return encoded
}

export function decodeControl(raw: Uint8Array): ControlFrame {
  if (raw.byteLength > controlLimit) throw new ControlError('control_too_large', 1009)
  try {
    return controlFrame.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)))
  } catch {
    throw new ControlError('invalid_control_message', 1007)
  }
}

export function sameBinding(a: Binding, b: Binding) {
  return (
    a.platformId === b.platformId &&
    a.userId === b.userId &&
    a.workspaceId === b.workspaceId &&
    a.nodeId === b.nodeId &&
    a.environmentId === b.environmentId &&
    a.teamId === b.teamId
  )
}
