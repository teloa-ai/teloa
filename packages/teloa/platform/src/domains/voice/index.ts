import type { Context } from 'cordis'
import { validVoiceRecording, voiceBytes } from '@teloa/protocol'
import { readRecording } from '@teloa/protocol/node'
import { requireConversation } from '../conversations/index.ts'
import { HttpError, type RequestContext } from '../http/index.ts'

export const voicePlugin = {
  inject: ['http', 'identity', 'database', 'nodes'],
  apply(ctx: Context) {
    let active = 0
    async function handle({ request, response, params }: RequestContext, record: boolean) {
      const owner = await ctx.identity.require(request),
        id = params.id!
      await requireConversation(ctx.database.pool, owner, id)
      const node = await ctx.nodes.registry.deploymentAssistant(owner)
      const authorize = async () => {
        const current = await ctx.identity.require(request)
        if (
          current.sessionId !== owner.sessionId ||
          node !== (await ctx.nodes.registry.deploymentAssistant(current))
        )
          throw new HttpError(403, 'speech_unavailable')
        await requireConversation(ctx.database.pool, current, id)
      }
      if (active >= 4) throw new HttpError(429, 'speech_busy')
      active++
      const stop = new AbortController(),
        cancel = () => stop.abort()
      response.once('close', cancel)
      let audio: Buffer | undefined
      try {
        if (record) {
          if (request.headers['content-type'] !== 'audio/wav')
            throw new HttpError(415, 'wav_required')
          const bytes = Number(request.headers['content-length'])
          if (bytes > voiceBytes) throw new HttpError(413, 'recording_too_large')
          // Every browser capture is a completed Blob or array with a known, bounded length.
          const interrupt = () => {
            if (!request.complete) request.destroy()
          }
          const inputDeadline = AbortSignal.any([stop.signal, AbortSignal.timeout(15000)])
          inputDeadline.addEventListener('abort', interrupt, { once: true })
          try {
            audio = await readRecording(request, bytes)
          } catch {
            throw new HttpError(422, 'invalid_recording')
          } finally {
            inputDeadline.removeEventListener('abort', interrupt)
          }
          if (!validVoiceRecording(audio)) throw new HttpError(422, 'invalid_recording')
          await authorize()
        }
        const result = await ctx.nodes.transcribe(node, id, audio, stop.signal, authorize)
        if (!record) return { ready: result.status === 'ready' }
        if (result.status === 'unprepared') throw new HttpError(409, 'speech_unprepared')
        if (result.status !== 'transcribed') throw new HttpError(503, 'speech_unavailable')
        return { conversationId: id, text: result.text }
      } finally {
        audio?.fill(0)
        active--
        response.off('close', cancel)
        stop.abort()
      }
    }
    ctx.http.route(ctx, 'GET', '/conversations/:id/voice', (r) => handle(r, false))
    ctx.http.route(ctx, 'POST', '/conversations/:id/voice', (r) => handle(r, true))
  },
}
