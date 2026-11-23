import { Context } from '@deepseek-ai/cordis'
import { setImmediate } from 'node:timers/promises'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import SpeechToText, { type SpeechProviderId } from '@deepseek-ai/dsh-experimental-speech-to-text'
import * as SenseVoice from '@deepseek-ai/dsh-experimental-speech-to-text-sensevoice'
import { validVoiceRecording, voiceBytes } from '@teloa/protocol'

const providerId = 'sensevoice-local' as SpeechProviderId

async function start(dataRoot: string) {
  const ctx = new Context()
  try {
    await ctx.plugin(LocalSubprocess)
    await ctx.plugin(SpeechToText, { defaultProvider: providerId, language: 'auto' })
    await ctx.plugin(SenseVoice, { dataRoot, maxAudioBytes: voiceBytes })
    const registry = ctx.get('speechToText')
    if (!registry) throw Error('speech_unavailable')
    return { registry, close: () => ctx.fiber.dispose() }
  } catch (error) {
    await ctx.fiber.dispose()
    throw error
  }
}

async function prepared(speech: SpeechToText, signal: AbortSignal, installing = false) {
  for await (const snapshot of speech.follow(signal)) {
    const service = snapshot.providers.find(
      (p) => p.id === providerId && p.location === 'host-local',
    )
    const state = service?.preparation
    if (!state) return false
    if (state.phase === 'ready' || state.phase === 'standby' || state.phase === 'waking')
      return true
    if (state.phase === 'failed' && installing)
      throw Error('本地语音模型准备失败。' + (state.download?.reason ?? state.phase))
    if (
      state.phase === 'checking' ||
      (installing && ['unprepared', 'downloading', 'loading'].includes(state.phase))
    )
      continue
    return false
  }
  signal.throwIfAborted()
  return false
}

/** The operator can acquire the pinned weights explicitly. A recording can only use a verified cache. */
export async function prepareLocalSpeech(directory: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const service = await start(directory)
  try {
    if (await prepared(service.registry, signal)) return
    // The inspection publishes its final snapshot before releasing the provider's preparation slot.
    await setImmediate(undefined, { signal })
    signal.throwIfAborted()
    service.registry.prepare(providerId)
    if (!(await prepared(service.registry, signal, true))) throw Error('speech_unprepared')
  } finally {
    await service.registry.cancelPreparation(providerId)
    await service.close()
  }
}

export function localSpeech(directory: string) {
  let current: ReturnType<typeof start> | undefined
  async function available(signal: AbortSignal) {
    signal.throwIfAborted()
    const entry = (current ??= start(directory))
    const service = await entry.catch((error: unknown) => {
      if (current === entry) current = undefined
      throw error
    })
    if (!(await prepared(service.registry, signal))) {
      // A subsequent recording also notices weights installed by a separate operator process.
      if (current === entry) {
        current = undefined
        await service.close()
      }
      return undefined
    }
    return service.registry
  }
  return {
    async ready(signal: AbortSignal) {
      return !!(await available(signal))
    },
    async transcribe(audio: Uint8Array, signal: AbortSignal) {
      if (!validVoiceRecording(audio)) throw Error('invalid_recording')
      const registry = await available(signal)
      if (!registry) throw Error('speech_unprepared')
      signal.throwIfAborted()
      const spec = registry.resolve({ audio, providerId, language: 'auto' })
      if (spec.provider.info.id !== providerId || spec.provider.info.location !== 'host-local')
        throw Error('speech_unavailable')
      const result = await registry.transcribe(spec, signal)
      signal.throwIfAborted()
      return result.text.trim()
    },
    async close() {
      const entry = current
      current = undefined
      if (entry) await (await entry).close()
    },
  }
}
