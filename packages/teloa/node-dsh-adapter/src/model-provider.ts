import { randomUUID } from 'node:crypto'
import { resolveModelHeaders, type ModelBackoff } from '@teloa/protocol'
import type { RuntimeModel } from '@teloa/protocol/node'

export function modelInvocation(
  model: RuntimeModel | undefined,
  fallbackKey: string | undefined,
  policy: ModelBackoff,
) {
  const retryPolicy = {
    mode: 'normal',
    maxRetries: policy.maxRetries,
    retryableCodes: ['RATE_LIMIT', 'SERVER'],
    backoff: {
      initialDelayMs: policy.initialDelayMs,
      maxDelayMs: policy.maxDelayMs,
      jitterRatio: 0,
    },
  }
  const value = model ? (model.secret.mode === 'value' ? model.secret.value : null) : fallbackKey
  const env: Record<string, string> = {}
  if (!model || model.provider === 'dsh-default') {
    if (typeof value !== 'string' || !value.trim()) throw Error('Model configuration incomplete')
    env.DEEPSEEK_API_KEY = value
    return {
      env,
      preload: false,
      patches: [
        { id: 'llm-deepseek', config: { retryPolicy } },
        ...(model && model.name !== 'default'
          ? [
              {
                id: 'agent-default-model',
                config: { provider: 'deepseek-official', model: model.name },
              },
            ]
          : []),
      ],
    }
  }
  const custom = model.provider === 'openai-compatible'
  const provider = custom ? 'teloa-configured' : model.provider
  let profile: Record<string, unknown>
  if (model.provider === 'amazon-bedrock') {
    if (!model.region || !value || typeof value === 'string' || value.kind !== 'aws')
      throw Error('Model configuration incomplete')
    env.AWS_REGION = model.region
    env.AWS_ACCESS_KEY_ID = value.accessKeyId
    env.AWS_SECRET_ACCESS_KEY = value.secretAccessKey
    if (value.sessionToken) env.AWS_SESSION_TOKEN = value.sessionToken
    env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS = 'true'
    env.AWS_EC2_METADATA_DISABLED = 'true'
    env.AWS_MAX_ATTEMPTS = '1' // DSH owns retries and their usage receipts.
    // The native route has no provider-level base URL for unlisted inference profile IDs.
    // pi-ai recognizes this standard endpoint and lets the SDK resolve the configured region.
    profile = {
      baseURL:
        'https://bedrock-runtime.' +
        model.region +
        '.amazonaws.com' +
        (model.region.startsWith('cn-') ? '.cn' : ''),
    }
  } else {
    if ((!custom && !value) || (custom && !model.url)) throw Error('Model configuration incomplete')
    profile = {
      apiKeyEnv: 'TELOA_TEAM_MODEL_KEY',
      ...(custom && { api: model.api ?? 'openai-completions', baseURL: model.url }),
    }
    // The SDK needs a constructor key even when the route explicitly replaces its authentication.
    env.TELOA_TEAM_MODEL_KEY =
      typeof value === 'string' && value ? value : 'unused-by-keyless-provider'
    if (custom && value) {
      const marker = randomUUID()
      env.TELOA_MODEL_HEADER_BINDING = JSON.stringify({
        marker,
        url: model.url,
        ...(model.headers && { headers: resolveModelHeaders(model, value) }),
      })
      profile.headers = { 'x-teloa-header-binding': marker }
    } else if (!value) {
      profile.headers = { Authorization: null, 'x-api-key': null }
    }
  }
  return {
    env,
    preload: !!env.TELOA_MODEL_HEADER_BINDING,
    patches: [
      {
        id: 'llm-pi-ai',
        config: {
          providers: { [provider]: { ...profile, retryPolicy, models: [{ id: model.name }] } },
        },
      },
      { id: 'agent-default-model', config: { provider, model: model.name } },
    ],
  }
}
