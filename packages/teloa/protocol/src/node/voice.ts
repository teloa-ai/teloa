import { z } from 'zod'
import { canonicalJson } from './operation.ts'
import { sha256 } from './files.ts'
import type { Binding } from './wire.ts'
import { voiceBytes } from '../workbench/voice.ts'

export const speechCapability = 'local-speech-v1'
export const speechLifetime = 90_000
export const speechPath = (id: string) => '/node/voice/' + id
const proof = z.string().regex(/^[A-Za-z0-9_-]{86}$/u)
const recording = z.strictObject({
  kind: z.literal('transcribe'),
  transport: z.enum(['fetch', 'receive']),
  bytes: z.int().min(46).max(voiceBytes),
  digest: z.string().regex(/^[a-f0-9]{64}$/u),
})
const intent = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('check') }),
  recording,
])
export const speechOffer = z.strictObject({
  type: z.literal('speechOffer'),
  id: z.uuid(),
  conversationId: z.uuid(),
  expires: z.int().positive(),
  intent,
  proof,
})
const state = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('ready') }),
  z.strictObject({ status: z.literal('receive') }),
  z.strictObject({ status: z.literal('unprepared') }),
  z.strictObject({ status: z.literal('unavailable') }),
  z.strictObject({
    status: z.literal('transcribed'),
    text: z
      .string()
      .max(4096)
      .refine((text) => !/\p{Cc}/u.test(text.replace(/[\t\r\n]/gu, ''))),
  }),
])
export const speechReply = z.strictObject({
  type: z.literal('speechReply'),
  id: z.uuid(),
  state,
  proof,
})
export const cancelSpeech = z.strictObject({ type: z.literal('cancelSpeech'), id: z.uuid(), proof })
export type SpeechOffer = z.infer<typeof speechOffer>
export type SpeechState = z.infer<typeof state>
export type SpeechReply = z.infer<typeof speechReply>
export type CancelSpeech = z.infer<typeof cancelSpeech>
export interface LocalSpeech {
  ready(signal: AbortSignal): Promise<boolean>
  transcribe(audio: Uint8Array, signal: AbortSignal): Promise<string>
  close(): Promise<void>
}
export function speechOfferDigest(binding: Binding, offer: Omit<SpeechOffer, 'proof'>) {
  return sha256(
    canonicalJson([binding, offer.id, offer.conversationId, offer.expires, offer.intent]),
  )
}
export function speechStateDigest(state: SpeechState) {
  return sha256(canonicalJson(state))
}

/** Only the caller that owns the returned buffer may retain it, until this request settles. */
export async function readRecording(stream: AsyncIterable<Uint8Array>, length: number) {
  if (!Number.isSafeInteger(length) || length < 46 || length > voiceBytes)
    throw Error('invalid_recording')
  const bytes = Buffer.alloc(length)
  let position = 0
  try {
    for await (const part of stream) {
      if (position + part.length > length) throw Error('invalid_recording')
      bytes.set(part, position)
      position += part.length
    }
    if (position !== length) throw Error('invalid_recording')
    return bytes
  } catch (error) {
    bytes.fill(0)
    throw error
  }
}
