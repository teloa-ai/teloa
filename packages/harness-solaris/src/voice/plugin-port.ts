import type {
  VoiceCall,
  VoiceCallContext,
  VoiceFailureReason,
  VoiceReadiness,
  VoiceTranscriptCandidate,
  VoiceTranscriptSeal,
} from '@teloa/contract'

export type VoiceTranscriptResult = Readonly<{
  text: string
  audioSha256: string
  receiptId: string
  providerId?: 'minimax' | 'sensevoice-local'
}>

export type VoicePcmSession = Readonly<{
  synthesize: (
    text: string,
    signal: AbortSignal,
    onAudio: (bytes: Uint8Array) => void | Promise<void>,
  ) => Promise<void>
  cancel: () => Promise<void>
  close: () => Promise<void>
}>

export type VoiceSpeech = Readonly<{
  speak: (
    text: string,
    signal: AbortSignal,
    onAudio: (bytes: Uint8Array) => void | Promise<void>,
  ) => Promise<void>
  transcribe: (
    audio: Uint8Array,
    format: 'wav' | 'mp3',
    signal: AbortSignal,
  ) => Promise<VoiceTranscriptResult | null>
  prepareRecognition?: (
    audio: Uint8Array,
    format: 'wav' | 'mp3',
    signal: AbortSignal,
  ) => Promise<VoiceTranscriptResult | null>
  warm?: (signal: AbortSignal) => Promise<void>
  signature?: () => Promise<string>
}>

export type VoiceTransportEvent =
  | Readonly<VoiceTranscriptCandidate & { type: 'transcript-candidate' }>
  | Readonly<{
      type: 'playback'
      callGeneration: string
      playbackGeneration: number
      state: 'playing' | 'idle'
    }>
  | Readonly<{ type: 'disconnected'; callGeneration: string }>
  | Readonly<{ type: 'error'; callGeneration: string; reason: VoiceFailureReason }>

export type VoiceConnection = Readonly<{
  interruptPlayback: (input: Readonly<{ playbackGeneration: number }>) => Promise<void>
  setMuted?: (input: Readonly<{ muted: boolean; callGeneration: string }>) => Promise<void>
  enqueueSpeech?: (
    input: Readonly<{
      utteranceId: string
      text: string
      callGeneration: string
      playbackGeneration: number
    }>,
  ) => Promise<void>
  prepareSpeech?: (
    input: Readonly<{
      utteranceId: string
      text: string
      callGeneration: string
      playbackGeneration: number
    }>,
  ) => () => void
  close: () => Promise<void>
}>

export type VoiceTransportConnectInput = Readonly<{
  callId: string
  callGeneration: string
  roleContext: VoiceCallContext
  signal: AbortSignal
  onEvent: (event: VoiceTransportEvent) => void
}>

export type VoiceTransport = Readonly<{
  readiness: () => Promise<VoiceReadiness>
  connect: (input: VoiceTransportConnectInput) => Promise<VoiceConnection>
  closePending?: (input: Readonly<{ callId: string; callGeneration: string }>) => Promise<void>
}>

export type VoiceConversationState = Readonly<{
  callId: string
  callGeneration: string
  turnId: string
  playbackGeneration: number
  state: 'waiting' | 'idle'
}>

export type VoiceStageTiming = Readonly<{
  callId: string
  callGeneration: string
  turnId?: string
  requestId?: string
  stage:
    | 'asr-start'
    | 'asr-completed'
    | 'model-submit'
    | 'final-response-first-text'
    | 'model-completed'
    | 'tts-prefetch-start'
    | 'tts-prefetch-first-pcm'
    | 'tts-start'
    | 'tts-first-pcm'
    | 'audio-first-send'
  at: number
}>

export type VoiceMediaSnapshot = Readonly<{
  token: string
  closing: boolean
  muted: boolean
  playbackGeneration: number
  speech: Readonly<{ utteranceId: string; playbackGeneration: number; audio: string }> | null
  realtime?: Readonly<{ path: string; protocol: 'teloa.voice.pcm.v1' }>
}>

export type VoiceMediaAdapter = Readonly<{
  transport: VoiceTransport
  snapshot: (input: unknown) => VoiceMediaSnapshot | null
  ready: (input: unknown) => void
  closed: (input: unknown) => void
  playback: (input: unknown) => void
  conversationState?: (input: VoiceConversationState) => void
  transcribe: (input: unknown) => Promise<VoiceTranscriptSeal | null>
  readTranscriptSeal: (receipt: string) => Promise<VoiceTranscriptSeal | null>
  inactiveCalls: () => readonly Readonly<{ callId: string; callGeneration: string }>[]
  dispose: () => void
}>

export type VoiceActivityDetector = Readonly<{
  predict: (pcm: Int16Array) => Promise<number>
  reset: () => void
  close: () => Promise<void>
}>

export type TeloaVoicePluginPort = Readonly<{
  speech: VoiceSpeech
  speakPcm: VoiceSpeech['speak']
  openPcmSession?: (signal: AbortSignal) => Promise<VoicePcmSession | null>
  openVad?: () => Promise<VoiceActivityDetector | null>
  configured: () => Promise<boolean>
  providerId: () => Promise<string>
  attach: (media: VoiceMediaAdapter) => () => void
  acceptTranscript: (receipt: string, expectedPlaybackGeneration: number) => Promise<unknown>
  recordTiming?: (input: VoiceStageTiming) => void
  interrupt: (callId: string) => Promise<VoiceCall>
  end: (callId: string) => Promise<VoiceCall>
  failure: (reason: VoiceFailureReason) => Error
}>
