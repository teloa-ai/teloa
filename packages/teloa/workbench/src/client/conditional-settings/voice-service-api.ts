export type SpeechProviderId = 'minimax' | 'openai' | 'elevenlabs'
export type SpeechRecognitionProviderId = 'minimax' | 'sensevoice-local'
export type VoiceServiceProvider = Readonly<{
  id: SpeechProviderId
  name: string
  configured: boolean
  model: string
  voiceId: string
}>
export type VoiceServiceSettings = Readonly<{
  providerId: SpeechProviderId
  configured: boolean
  writable: boolean
  secure: boolean
  model: string
  voiceId: string
  providers: readonly VoiceServiceProvider[]
  asr: Readonly<{ providerId: SpeechRecognitionProviderId; configured: boolean }>
}>
export type VoiceServiceProfileSave = Readonly<{
  providerId: SpeechProviderId
  model: string
  voiceId: string
  apiKey?: string
  setDefault?: boolean
  asrProviderId?: SpeechRecognitionProviderId
}>
export type VoiceServiceSave =
  | VoiceServiceProfileSave
  | Readonly<{ asrProviderId: SpeechRecognitionProviderId }>
  | Readonly<{ providerId: SpeechProviderId; voiceId: string }>
export type VoiceServicePreview = Readonly<{
  model: string
  voiceId: string
  sampleLanguage?: 'zh' | 'en'
}>
export type VoiceServiceProbe = Readonly<{
  providerId: SpeechProviderId
  tts: true
  mime: 'audio/mpeg'
  audio: string
}>
/** Presentation contract for the retained settings and voice picker. */
export interface VoiceServiceApi {
  status(): Promise<VoiceServiceSettings>
  save(input: VoiceServiceSave): Promise<VoiceServiceSettings>
  test(
    providerId: SpeechProviderId,
    signal: AbortSignal,
    voice?: VoiceServicePreview,
  ): Promise<VoiceServiceProbe>
}
