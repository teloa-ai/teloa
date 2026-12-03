import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime'
import { turnUsage, type CredentialMaterial, type ModelConfiguration } from '@teloa/protocol'
import { failedStatus, noReceipt, transportFailure, type ModelAnswer } from './provider.ts'

export async function callBedrock(
  model: ModelConfiguration,
  credential: CredentialMaterial | null,
  system: string,
  input: string,
  maxTokens: number,
  signal: AbortSignal,
): Promise<ModelAnswer> {
  if (!model.region || !credential || typeof credential === 'string' || credential.kind !== 'aws')
    return { ...noReceipt, outcome: 'failed', reason: 'model_credentials_rejected' }
  const { accessKeyId, secretAccessKey, sessionToken } = credential
  const client = new BedrockRuntimeClient({
    region: model.region,
    credentials: { accessKeyId, secretAccessKey, ...(sessionToken && { sessionToken }) },
    maxAttempts: 1,
    ignoreConfiguredEndpointUrls: true,
    authSchemePreference: ['sigv4'],
  })
  try {
    const result = await client.send(
      new ConverseCommand({
        modelId: model.model,
        system: [{ text: system }],
        messages: [{ role: 'user', content: [{ text: input }] }],
        inferenceConfig: { maxTokens },
      }),
      { abortSignal: signal },
    )
    const text = result.output?.message?.content
      ?.map((block) => block.text ?? '')
      .join('')
      .trim()
    const tokens = result.usage,
      read = tokens?.cacheReadInputTokens,
      write = tokens?.cacheWriteInputTokens
    const usage = turnUsage.safeParse({
      input:
        tokens?.inputTokens === undefined
          ? undefined
          : tokens.inputTokens + (read ?? 0) + (write ?? 0),
      output: tokens?.outputTokens,
      ...(read !== undefined && { cacheRead: read }),
      ...(write !== undefined && { cacheWrite: write }),
    })
    const meta = { ...noReceipt, usage: usage.success ? usage.data : null }
    return text && text.length <= 65536 && result.stopReason === 'end_turn'
      ? { ...meta, outcome: 'ok', text }
      : { ...meta, outcome: 'failed', reason: 'model_response_incomplete' }
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
    return status ? failedStatus(status) : transportFailure(error)
  } finally {
    client.destroy()
  }
}
