import { en, zh, ja, es, fr, de, pt, type ModelsKey } from './dsh/locales.ts'
import type { ProductLocale } from '../i18n/locale.ts'
import type { ModelProvider } from '@teloa/protocol'
export function providerCopy(locale: ProductLocale) {
  const dict = locale.startsWith('zh')
    ? zh
    : (({ ja, es, fr, de, pt } as Record<string, typeof zh>)[locale] ?? en)
  return (key: ModelsKey): string => dict[key]
}
export function providerName(id: ModelProvider, custom: string) {
  const names: Record<string, string> = {
    'dsh-default': 'DeepSeek',
    'openai-compatible': custom,
    'amazon-bedrock': 'Amazon Bedrock',
    openai: 'OpenAI',
    anthropic: 'Anthropic',
    minimax: 'MiniMax',
    'minimax-cn': 'MiniMax (CN)',
    moonshotai: 'Moonshot AI',
    'moonshotai-cn': 'Moonshot AI (CN)',
    google: 'Google',
    groq: 'Groq',
    openrouter: 'OpenRouter',
    xai: 'xAI',
    nvidia: 'NVIDIA',
    'kimi-coding': 'Kimi Coding',
  }
  return names[id] ?? id
}
