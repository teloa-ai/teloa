import { z } from 'zod'
import { voiceTranscriptText } from '@teloa/protocol'
import { HttpError, limitedJson } from '../http/index.ts'

const reply = z.object({
  base_resp: z.object({ status_code: z.literal(0) }).optional(),
  text: voiceTranscriptText,
})
/** Fixed official speech recognition endpoint. Neither settings nor a recording may supply a new destination. */
export async function minimaxTranscript(bytes: Buffer, key: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const form = new FormData()
  form.set('model', 'asr-1.0')
  form.set('response_format', 'json')
  form.set('stream', 'false')
  form.set('file', new Blob([Uint8Array.from(bytes)], { type: 'audio/wav' }), 'recording.wav')
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(60000)])
  try {
    const response = await fetch('https://api.minimax.io/v1/speech_to_text', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key },
      redirect: 'error',
      body: form,
      signal: deadline,
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new HttpError(503, 'speech_unavailable')
    }
    return reply.parse(await limitedJson(response)).text.trim()
  } catch {
    throw new HttpError(503, 'speech_unavailable')
  }
}
