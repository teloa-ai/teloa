import { randomUUID, type KeyObject } from 'node:crypto'
import {
  canonicalJson,
  dialogueMaterialPath,
  dialogueMilestonePath,
  employeeDialogueInput,
  materialToolCall,
  materialToolResult,
  openScopedInput,
  projectMilestoneResult,
  signedProjectMilestoneCall,
  scopedKey,
  type ChatTurn,
  type ExecutionCommand,
  type Pairing,
  type ProjectMilestoneCall,
} from '@teloa/protocol/node'
import { requestNodeInput } from './scoped-request.ts'
import { requestPrivateInput, type PrivateInputChannel } from './private-input-channel.ts'
import { localModel } from './model.ts'

export async function employeeTurn(
  channel: PrivateInputChannel | undefined,
  identity: KeyObject,
  pairing: Pairing,
  command: ExecutionCommand,
  action: Extract<ExecutionCommand['action'], { kind: 'employeeDialogue' }>,
  signal: AbortSignal,
): Promise<
  Pick<
    ChatTurn,
    | 'text'
    | 'model'
    | 'materials'
    | 'projectMilestones'
    | 'projectAdjustments'
    | 'projectRetrospective'
  >
> {
  if (!channel || !pairing.binding.teamId) throw new Error('Employee dialogue not negotiated')
  const keys = await scopedKey()
  const sealed = await requestPrivateInput(
    channel,
    identity,
    pairing,
    command,
    'employee-dialogue',
    keys.publicKey,
    signal,
  )
  if (!sealed) throw new Error('Employee dialogue input unavailable')
  const input = await openScopedInput(keys.privateKey, employeeDialogueInput, sealed)
  if (
    input.executionId !== command.executionId ||
    input.conversationId !== action.conversationId ||
    input.inputMessageId !== action.inputMessageId ||
    input.teamId !== pairing.binding.teamId ||
    input.nodeId !== pairing.binding.nodeId ||
    input.employeeId !== action.employeeId ||
    input.accountId !== action.modelAccountId ||
    Date.parse(input.expiresAt) <= Date.now()
  )
    throw new Error('Employee dialogue input out of scope')
  return {
    text: input.prompt,
    model: localModel(input.model),
    ...(input.projectAdjustments ? { projectAdjustments: true as const } : {}),
    ...(input.projectRetrospective ? { projectRetrospective: true as const } : {}),
    ...(input.projectMilestones || input.projectRetrospective
      ? {
          projectMilestones: async (call: ProjectMilestoneCall, requestSignal?: AbortSignal) => {
            const isRetrospective =
              call.kind === 'read-retrospective' || call.kind === 'submit-retrospective'
            if (isRetrospective ? !input.projectRetrospective : !input.projectMilestones)
              throw new Error('Project tool unavailable')
            if (call.kind === 'propose-adjustment' && !input.projectAdjustments)
              throw new Error('Project adjustment unavailable')
            const body = canonicalJson(
              signedProjectMilestoneCall.parse({ key: keys.publicKey, call }),
            )
            const active = requestSignal ? AbortSignal.any([requestSignal, signal]) : signal
            const response =
              channel instanceof URL
                ? await requestNodeInput(
                    channel,
                    dialogueMilestonePath(command.executionId),
                    identity,
                    pairing,
                    command.commandId,
                    body,
                    active,
                  )
                : await channel.readMilestone(command, body, active)
            if (!response) throw new Error('Project milestone unavailable')
            return openScopedInput(keys.privateKey, projectMilestoneResult, response)
          },
        }
      : {}),
    materials: {
      canEdit: input.canEdit,
      call: async (raw, requestSignal) => {
        const call = materialToolCall.parse(raw)
        if (call.kind === 'revise' && !input.canEdit) throw new Error('Material edit unavailable')
        const body = canonicalJson({ key: keys.publicKey, callId: randomUUID(), call })
        const active = requestSignal ? AbortSignal.any([requestSignal, signal]) : signal
        const response =
          channel instanceof URL
            ? await requestNodeInput(
                channel,
                dialogueMaterialPath(command.executionId),
                identity,
                pairing,
                command.commandId,
                body,
                active,
              )
            : await channel.readMaterial(command, body, active)
        if (!response) throw new Error('Material unavailable')
        return openScopedInput(keys.privateKey, materialToolResult, response)
      },
    },
  }
}
