import type { Context } from 'cordis'
import { WebSocket } from 'ws'
import {
  ControlError,
  cliEnvironmentProtocolVersion,
  applicationCliProtocolVersion,
  employeeScriptProtocolVersion,
  skillApplicationProtocolVersion,
  encodeControl,
  type Binding,
  type ControlFrame,
  type SkillAuthorityRequest,
  type SkillAuthorityReply,
} from '@teloa/protocol/node'

type Answer = (
  binding: Binding,
  request: SkillAuthorityRequest,
  environmentCredentials: boolean,
  scriptApplications: boolean,
) => Promise<SkillAuthorityReply>
/** Small signed control messages share the already paired socket in either connection direction. */
export class SkillAuthorityChannel {
  constructor(
    private readonly catalogCheck?: (
      socket: WebSocket,
      request: SkillAuthorityRequest,
    ) => Promise<SkillAuthorityReply> | undefined,
  ) {}
  private answer: Answer | undefined
  private readonly sockets = new WeakMap<
    WebSocket,
    { version: number; localMcp: boolean; pending: Set<string> }
  >()
  register(ctx: Context, answer: Answer) {
    this.answer = answer
    ctx.on('dispose', () => {
      if (this.answer === answer) this.answer = undefined
    })
  }
  get available() {
    return !!this.answer
  }
  enable(socket: WebSocket, version: number, localMcp = false) {
    this.sockets.set(socket, { version, localMcp, pending: new Set() })
  }
  async receive(
    socket: WebSocket,
    binding: Binding,
    frame: Extract<ControlFrame, { type: 'skillAuthorityQuery' }>,
    current: () => boolean,
  ) {
    const channel = this.sockets.get(socket)
    if (!channel) throw new ControlError('skill_authority_not_negotiated')
    const { pending, version } = channel
    const scriptApplications = version >= skillApplicationProtocolVersion
    if (pending.has(frame.ticket)) return
    const send = (reply: SkillAuthorityReply) => {
      if (current() && socket.readyState === WebSocket.OPEN)
        socket.send(encodeControl({ type: 'skillAuthorityResponse', ticket: frame.ticket, reply }))
    }
    if (
      !this.answer ||
      (!scriptApplications && frame.request.kind === 'application') ||
      (!channel.localMcp &&
        (frame.request.kind === 'localMcpList' || frame.request.kind === 'localMcpRead')) ||
      pending.size >= 8 ||
      (version < applicationCliProtocolVersion &&
        (frame.request.kind === 'cliList' || frame.request.kind === 'cliPermit')) ||
      (version < employeeScriptProtocolVersion &&
        (frame.request.kind === 'list' ||
          (frame.request.kind === 'permit' && frame.request.call.grants)))
    )
      return send({ kind: 'unavailable' })
    pending.add(frame.ticket)
    try {
      send(
        await (this.catalogCheck?.(socket, frame.request) ??
          this.answer(
            binding,
            frame.request,
            version >= cliEnvironmentProtocolVersion,
            scriptApplications,
          )),
      )
    } catch {
      send({ kind: 'unavailable' })
    } finally {
      pending.delete(frame.ticket)
    }
  }
}
