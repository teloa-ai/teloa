import type { Context } from 'cordis'
import { WebSocket } from 'ws'
import {
  ControlError,
  encodeControl,
  type Binding,
  type ControlFrame,
  type SkillAuthorityRequest,
  type SkillAuthorityReply,
} from '@teloa/protocol/node'

type Answer = (binding: Binding, request: SkillAuthorityRequest) => Promise<SkillAuthorityReply>
/** Small signed control messages share the already paired socket in either connection direction. */
export class SkillAuthorityChannel {
  private answer: Answer | undefined
  private readonly sockets = new WeakMap<WebSocket, Set<string>>()
  private readonly directories = new WeakSet<WebSocket>()
  private readonly cli = new WeakSet<WebSocket>()
  register(ctx: Context, answer: Answer) {
    this.answer = answer
    ctx.on('dispose', () => {
      if (this.answer === answer) this.answer = undefined
    })
  }
  get available() {
    return !!this.answer
  }
  enable(socket: WebSocket, directory: boolean, cli = false) {
    this.sockets.set(socket, new Set())
    if (directory) this.directories.add(socket)
    if (cli) this.cli.add(socket)
  }
  async receive(
    socket: WebSocket,
    binding: Binding,
    frame: Extract<ControlFrame, { type: 'skillAuthorityQuery' }>,
    current: () => boolean,
  ) {
    const pending = this.sockets.get(socket)
    if (!pending) throw new ControlError('skill_authority_not_negotiated')
    if (pending.has(frame.ticket)) return
    const send = (reply: SkillAuthorityReply) => {
      if (current() && socket.readyState === WebSocket.OPEN)
        socket.send(encodeControl({ type: 'skillAuthorityResponse', ticket: frame.ticket, reply }))
    }
    if (
      !this.answer ||
      pending.size >= 8 ||
      (!this.cli.has(socket) &&
        (frame.request.kind === 'cliList' || frame.request.kind === 'cliPermit')) ||
      (!this.directories.has(socket) &&
        (frame.request.kind === 'list' ||
          (frame.request.kind === 'permit' && frame.request.call.grants)))
    )
      return send({ kind: 'unavailable' })
    pending.add(frame.ticket)
    try {
      send(await this.answer(binding, frame.request))
    } catch {
      send({ kind: 'unavailable' })
    } finally {
      pending.delete(frame.ticket)
    }
  }
}
