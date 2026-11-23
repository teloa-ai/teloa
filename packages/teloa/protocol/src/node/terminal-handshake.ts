import type { KeyObject } from 'node:crypto'
import type { EventEmitter } from 'node:events'
import { z } from 'zod'
import { checkRequestProof, requestProof, sha256 } from './files.ts'
import { connectionNonce } from './proof.ts'
import {
  nodeTerminalPath,
  terminalDigest,
  terminalNonce,
  terminalSignature,
  type TerminalIntent,
} from './terminals.ts'
import type { Pairing } from './wire.ts'

interface Socket extends EventEmitter {
  send: (data: string) => void
  close: (code: number, reason: string) => void
}
const intro = z.strictObject({ type: z.literal('hello'), nonce: terminalNonce })
const challenge = z.strictObject({
  type: z.literal('challenge'),
  nonce: terminalNonce,
  proof: terminalSignature,
})
const signature = z.strictObject({ type: z.literal('proof'), proof: terminalSignature })
const accepted = z.strictObject({ type: z.literal('bound') })
/** The same two-nonce transcript authenticates either dial direction, one data socket and one fixed PTY. */
export function authenticateTerminal(
  role: 'node' | 'platform',
  socket: Socket,
  pairing: Pairing,
  key: KeyObject,
  intent: TerminalIntent,
  ready: () => void,
) {
  let phase = 0,
    nodeNonce = role === 'node' ? connectionNonce() : '',
    platformNonce = role === 'platform' ? connectionNonce() : ''
  const digest = terminalDigest(pairing.binding, intent)
  const transcript = () => sha256(JSON.stringify([digest, nodeNonce, platformNonce]))
  const send = (v: unknown) => socket.send(JSON.stringify(v))
  function cleanup() {
    clearTimeout(timer)
    socket.off('message', receive)
    socket.off('close', cleanup)
  }
  function reject() {
    cleanup()
    socket.close(1008, 'terminal_identity_rejected')
  }
  function receive(raw: Buffer, binary: boolean) {
    try {
      if (binary || !Buffer.isBuffer(raw) || raw.length > 1024 || Date.now() >= intent.expires)
        throw Error()
      const value: unknown = JSON.parse(raw.toString('utf8'))
      if (role === 'platform') {
        if (phase === 0) {
          nodeNonce = intro.parse(value).nonce
          phase = 1
          send({
            type: 'challenge',
            nonce: platformNonce,
            proof: requestProof(
              key,
              intent.ticket,
              'TERMINAL-PLATFORM',
              nodeTerminalPath,
              transcript(),
            ),
          })
        } else {
          const proof = signature.parse(value).proof
          if (
            !checkRequestProof(
              pairing.nodeKey,
              intent.ticket,
              'TERMINAL-NODE',
              nodeTerminalPath,
              transcript(),
              proof,
            )
          )
            throw Error()
          cleanup()
          send({ type: 'bound' })
          ready()
        }
      } else if (phase === 0) {
        const c = challenge.parse(value)
        platformNonce = c.nonce
        if (
          !checkRequestProof(
            pairing.platformKey,
            intent.ticket,
            'TERMINAL-PLATFORM',
            nodeTerminalPath,
            transcript(),
            c.proof,
          )
        )
          throw Error()
        phase = 1
        send({
          type: 'proof',
          proof: requestProof(key, intent.ticket, 'TERMINAL-NODE', nodeTerminalPath, transcript()),
        })
      } else {
        accepted.parse(value)
        cleanup()
        ready()
      }
    } catch {
      reject()
    }
  }
  const timer = setTimeout(reject, Math.max(1, Math.min(intent.expires - Date.now(), 8000))).unref()
  socket.on('message', receive)
  socket.once('close', cleanup)
  if (role === 'node') send({ type: 'hello', nonce: nodeNonce })
}
