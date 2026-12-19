import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { TeloaSolarisHost, UpgradeRoute } from '@teloa/harness-solaris/server'
import type { TeloaVoicePluginPort } from '@teloa/harness-solaris/voice-plugin'
import { WebSocketServer } from 'ws'
import { createRealtimeVoiceMedia, realtimeVoicePath, realtimeVoiceProtocol } from './server.ts'

export const name = 'teloa-realtime-voice'
export { createRealtimeVoiceMedia, realtimeVoicePath, realtimeVoiceProtocol } from './server.ts'

export type AttachRealtimeVoiceOptions = Readonly<{
  voicePort: TeloaVoicePluginPort
  registerUpgrade: (route: UpgradeRoute) => () => void
  authorizeSocket: (request: IncomingMessage) => boolean
}>

export type AttachedRealtimeVoice = Readonly<{
  dispose: () => Promise<void>
}>

export function attachRealtimeVoice(options: AttachRealtimeVoiceOptions): AttachedRealtimeVoice {
  const bridge = createRealtimeVoiceMedia(options.voicePort)
  const acceptor = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
    handleProtocols: protocols => (protocols.has(realtimeVoiceProtocol) ? realtimeVoiceProtocol : false),
  })

  let detach: (() => void) | undefined
  let unregisterUpgrade: (() => void) | undefined
  try {
    detach = options.voicePort.attach(bridge.media)
    unregisterUpgrade = options.registerUpgrade({
      path: realtimeVoicePath,
      handler(request: IncomingMessage, socket: Duplex, head: Buffer) {
        const protocols = String(request.headers['sec-websocket-protocol'] ?? '')
          .split(',')
          .map(value => value.trim())
        if (
          request.url !== realtimeVoicePath ||
          !protocols.includes(realtimeVoiceProtocol) ||
          !options.authorizeSocket(request)
        ) {
          socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
          return
        }
        acceptor.handleUpgrade(request, socket, head, client => bridge.accept(client))
      },
    })
  } catch (error) {
    unregisterUpgrade?.()
    detach?.()
    bridge.media.dispose()
    acceptor.close()
    throw error
  }

  let disposed = false
  return {
    async dispose() {
      if (disposed) return
      disposed = true
      unregisterUpgrade?.()
      try {
        await bridge.closeAll()
      } finally {
        detach?.()
        bridge.media.dispose()
        acceptor.close()
      }
    },
  }
}

export function attachRealtimeVoiceToHost(
  host: TeloaSolarisHost,
  voicePort: TeloaVoicePluginPort,
): AttachedRealtimeVoice {
  return attachRealtimeVoice({
    voicePort,
    registerUpgrade: route => host.registerUpgrade(route),
    authorizeSocket: req => host.auth.isAuthorized(req) && host.auth.isSameOriginAllowed(req),
  })
}
