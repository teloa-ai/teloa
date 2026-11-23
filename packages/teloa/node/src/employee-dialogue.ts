import { randomUUID, type KeyObject } from 'node:crypto'
import {
  canonicalJson,
  employeeDialogueInput,
  materialToolCall,
  materialToolResult,
  openScopedInput,
  scopedKey,
  type ChatTurn,
  type ExecutionCommand,
  type Pairing,
} from '@teloa/protocol/node'
import { requestNodeInput } from './scoped-request.ts'
import { localModel } from './model.ts'

export async function employeeTurn(
  origin: URL | undefined,
  identity: KeyObject,
  pairing: Pairing,
  command: ExecutionCommand,
  action: Extract<ExecutionCommand['action'], { kind: 'employeeDialogue' }>,
  signal: AbortSignal,
): Promise<Pick<ChatTurn, 'text' | 'model' | 'materials'>> {
  if (!origin || !pairing.binding.teamId) throw new Error('Employee dialogue not negotiated')
  const path = '/node/employee-dialogues/' + command.executionId,
    keys = await scopedKey()
  const sealed = await requestNodeInput(
    origin,
    path + '/input',
    identity,
    pairing,
    command.commandId,
    canonicalJson(keys.publicKey),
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
    materials: {
      canEdit: input.canEdit,
      call: async (raw, requestSignal) => {
        const call = materialToolCall.parse(raw)
        if (call.kind === 'revise' && !input.canEdit) throw new Error('Material edit unavailable')
        const response = await requestNodeInput(
          origin,
          path + '/materials',
          identity,
          pairing,
          command.commandId,
          canonicalJson({ key: keys.publicKey, callId: randomUUID(), call }),
          requestSignal ? AbortSignal.any([requestSignal, signal]) : signal,
        )
        if (!response) throw new Error('Material unavailable')
        return openScopedInput(keys.privateKey, materialToolResult, response)
      },
    },
  }
}
