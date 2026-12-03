import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all'
import { modelProvider, type ModelProviderCatalog, type ModelRoute } from '@teloa/protocol'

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
    return { api: 'openai-completions', url: 'https://api.deepseek.com' }
  if (route.provider === 'amazon-bedrock') throw Error('signed_model_required')
  const models = getBuiltinModels(route.provider)
  const entry = models.find((model) => model.id === id) ?? models[0]!
  return { api: entry.api, url: entry.baseUrl }
}
