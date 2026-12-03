import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all'
import {
  reasoningLevels,
  type ReasoningLevel,
  modelProvider,
  type DetailedModelCatalog,
  type ModelProviderCatalog,
  type ModelRoute,
} from '@teloa/protocol'

export function detailedCatalog(): DetailedModelCatalog {
  return Object.fromEntries(
    modelProvider.options.map((provider) => [
      provider,
      provider === 'openai-compatible'
        ? []
        : provider === 'dsh-default'
          ? [
              {
                id: 'deepseek-flash',
                name: 'DeepSeek-V4.1-Flash',
                contextWindow: 1048576,
                input: ['text', 'image'],
              },
              {
                id: 'deepseek-v4-pro',
                name: 'DeepSeek-V4-Pro',
                contextWindow: 1048576,
                input: ['text'],
              },
            ]
          : getBuiltinModels(provider).map(({ id, name, contextWindow, maxTokens, input }) => ({
              id,
              name,
              contextWindow,
              maxTokens,
              input,
            })),
    ]),
  )
}
export function reasoningChoices(
  provider: ModelRoute['provider'],
  id: string,
  declared?: NonNullable<ModelRoute['detail']>['reasoningEfforts'],
): { efforts: ReasoningLevel[]; defaultEffort: ReasoningLevel | null } {
  if (provider === 'dsh-default')
    return { efforts: ['off', 'low', 'high', 'max'], defaultEffort: 'high' }
  if (declared !== undefined)
    return {
      efforts: declared === false ? [] : reasoningLevels.filter((k) => Object.hasOwn(declared, k)),
      defaultEffort: null,
    }
  const entry =
    provider === 'openai-compatible'
      ? undefined
      : getBuiltinModels(provider).find((m) => m.id === id)
  if (!entry?.reasoning) return { efforts: [], defaultEffort: null }
  return {
    efforts: reasoningLevels.filter((k) => {
      const wire = entry.thinkingLevelMap?.[k]
      return wire !== null && ((k !== 'xhigh' && k !== 'max') || wire !== undefined)
    }),
    defaultEffort: null,
  }
}
export function modelCatalog(): ModelProviderCatalog {
  return Object.fromEntries(
    modelProvider.options.map((provider) => [
      provider,
      provider === 'openai-compatible'
        ? []
        : getBuiltinModels(provider === 'dsh-default' ? 'deepseek' : provider).map(
            (model) => model.id,
          ),
    ]),
  )
}
export function httpModelRoute(route: ModelRoute, id: string) {
  if (route.provider === 'openai-compatible')
    return { api: route.api ?? 'openai-completions', url: route.url! }
  if (route.provider === 'dsh-default')
    return route.url
      ? { api: 'anthropic-messages', url: route.url }
      : { api: 'openai-completions', url: 'https://api.deepseek.com' }
  if (route.provider === 'amazon-bedrock') throw Error('signed_model_required')
  const models = getBuiltinModels(route.provider)
  const entry = models.find((model) => model.id === id) ?? models[0]!
  return { api: entry.api, url: route.url ?? entry.baseUrl }
}
