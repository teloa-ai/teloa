import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import {
  chatCapability,
  connectionNonce,
  controlLimit,
  encodeControl,
  readControlFrames,
  sameBinding,
  signHandshake,
  verifyHandshake,
} from '../../packages/teloa/protocol/lib/node/index.js'

const require = createRequire(new URL('../../packages/teloa/node/package.json', import.meta.url))
const { WebSocket } = require('ws')

// The scripted peer uses a real socket, the production codec and an independently paired test key.
// Tests control the exact boundary between durable local admission, transport and acknowledgement.
export async function openPeer(
  endpoint,
  pairing,
  key,
  { versions = [1], proofFrom, capabilities = [chatCapability] } = {},
) {
  const socket = new WebSocket(endpoint, { maxPayload: controlLimit, perMessageDeflate: false })
  await once(socket, 'open')
  const frames = readControlFrames(socket)
  const receive = async (type) => {
    const result = await frames.next()
    assert.equal(result.done, false, 'connection closed while waiting for ' + type)
    assert.equal(result.value.type, type)
    return result.value
  }
  const send = (frame) => socket.send(encodeControl(frame))
  const hello = {
    type: 'hello',
    nodeId: pairing.binding.nodeId,
    versions,
    capabilities,
    nonce: connectionNonce(),
  }
  const closed = once(socket, 'close')
  send(hello)
  // Register an iterator before the peer can reply or reject its first frame.
  const first = await frames.next()
  if (first.done) {
    const [code] = await closed
    return { code }
  }
  const challenge = first.value
  assert.equal(challenge.step, 'challenge')
  assert.ok(sameBinding(challenge.binding, pairing.binding))
  verifyHandshake(pairing.platformKey, 'platform', hello, challenge, challenge.signature)
  const proof = proofFrom ?? signHandshake(key, 'node', hello, challenge)
  send({ type: 'ready', step: 'proof', signature: proof })
  const ready = await frames.next()
  if (ready.done) {
    const [code] = await closed
    return { code }
  }
  assert.equal(ready.value.step, 'accepted')
  return {
    socket,
    version: challenge.version,
    receive,
    send,
    proof,
    closed,
    stop: async () => {
      socket.terminate()
      await closed
      await frames.return()
    },
  }
}
