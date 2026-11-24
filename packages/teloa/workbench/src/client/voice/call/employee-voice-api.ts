import type { DuplexVoiceFailureReason } from './duplex-voice.ts'

export type VoiceMediaIdentity = { callId: string; callGeneration: string }
export type VoiceMediaBinding = VoiceMediaIdentity & { token: string }
export type VoiceCall = {
  id: string
  callGeneration: string
  state: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'ended' | 'failed'
  failure: DuplexVoiceFailureReason | null
}
export type VoiceMediaSnapshot = {
  token: string
  closing: boolean
  playbackGeneration: number
  speech: { playbackGeneration: number; audio: string } | null
  realtime?: { path: '/teloa-voice/stream'; protocol: 'teloa.voice.pcm.v1' }
}
type CallStart = { requestId: string; sessionId: string } & (
  | { target: 'assistant'; expectedContextVersion: number }
  | { roleId: string; expectedRoleVersion: number }
)

/** 通话条只接收已绑定宿主提供的能力。网页录音草稿使用独立入口。 */
export interface EmployeeVoiceApi {
  readiness(): Promise<{ status: 'ready' | 'unavailable' }>
  start(input: CallStart): Promise<VoiceCall>
  read(requestId: string): Promise<VoiceCall | null>
  end(requestId: string): Promise<{ call: VoiceCall | null }>
  interrupt(callId: string): Promise<VoiceCall>
  muted(input: VoiceMediaIdentity & { muted: boolean }): Promise<void>
  media(input: VoiceMediaIdentity): Promise<VoiceMediaSnapshot | null>
  ready(input: VoiceMediaBinding): Promise<void>
  closed(input: VoiceMediaBinding): Promise<void>
  turn(input: { callId: string; commitId: string }): Promise<{
    state: 'unknown' | 'queued' | 'active' | 'ended'
    speech: 'not-ready' | 'queued' | 'suppressed' | 'unknown'
    replyExpected: boolean
    reason: string | null
  }>
  playback(
    input: VoiceMediaBinding & { playbackGeneration: number; state: 'playing' | 'idle' },
  ): Promise<void>
  audio(input: VoiceMediaBinding & { turnId: string; audio: string }): Promise<{
    text: string | null
    receipt: { commitId?: string } | null
  }>
}
