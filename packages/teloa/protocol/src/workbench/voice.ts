import { z } from 'zod'

export const recognitionProvider = z.enum(['sensevoice-local', 'minimax'])
export type RecognitionProvider = z.infer<typeof recognitionProvider>
export interface RecognitionSettings {
  provider: RecognitionProvider
  revision: number
  credentialConfigured: boolean
}
const revision = z.int().nonnegative()
export const changeRecognition = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('select'), revision, provider: recognitionProvider }),
  z.strictObject({
    action: z.literal('save-key'),
    revision,
    value: z
      .string()
      .trim()
      .min(1)
      .max(8192)
      .regex(/^[!-~]+$/u),
  }),
  z.strictObject({ action: z.literal('clear-key'), revision }),
])
export type ChangeRecognition = z.infer<typeof changeRecognition>
export const voiceSelectionHeader = 'x-teloa-recognition'
export const voiceTranscriptText = z
  .string()
  .max(4096)
  .refine((text) => !/\p{Cc}/u.test(text.replace(/[\t\r\n]/gu, '')))

/** Browser recordings use a bounded, uncompressed WAV. Duration and format are identical at both ends. */
export const voiceSeconds = 15
export const voiceBytes = 44 + 32000 * voiceSeconds

export function validVoiceRecording(data: Uint8Array): boolean {
  if (data.byteLength < 46 || data.byteLength > voiceBytes || data.byteLength % 2) return false
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  return (
    view.getUint32(0) === 0x52494646 &&
    view.getUint32(4, true) === data.byteLength - 8 &&
    view.getUint32(8) === 0x57415645 &&
    view.getUint32(12) === 0x666d7420 &&
    view.getUint32(16, true) === 16 &&
    view.getUint16(20, true) === 1 &&
    view.getUint16(22, true) === 1 &&
    view.getUint32(24, true) === 16000 &&
    view.getUint32(28, true) === 32000 &&
    view.getUint16(32, true) === 2 &&
    view.getUint16(34, true) === 16 &&
    view.getUint32(36) === 0x64617461 &&
    view.getUint32(40, true) === data.byteLength - 44
  )
}
