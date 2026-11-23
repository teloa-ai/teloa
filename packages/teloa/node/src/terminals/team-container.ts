import { fork } from 'node:child_process'
import { createPrivateKey } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pairingSchema, publicIdentity } from '@teloa/protocol/node'
import { NodeWorkspace } from '../workspace.ts'
import { NodeTerminals } from './index.ts'
import { ContainerSocket, commandFrom, validEnvelope, type Post } from './container-bridge.ts'

// Only the per-team container launcher chooses this entry point. Its Agent and DSH keep the image's ordinary account.
if (
  process.platform !== 'linux' ||
  process.getuid?.() !== 0 ||
  process.env.TELOA_NODE_KIND !== 'container'
)
  throw Error('Expected the operator of a team work container')
const pairing = pairingSchema.parse(JSON.parse(process.env.TELOA_NODE_PAIRING_JSON ?? 'null'))
if (!pairing.binding.teamId) throw Error('Expected an enrolled team container')
const account = readFileSync('/etc/passwd', 'utf8')
  .split('\n')
  .find((line) => line.startsWith('node:'))
  ?.split(':')
if (!account || !Number(account[2]) || !Number(account[3]))
  throw Error('Missing ordinary Node account')
const mode = process.argv[2] ?? 'connect'
if (mode !== 'connect' && mode !== 'listen')
  throw Error('Expected a team Node connection direction')
const address = mode === 'connect' ? new URL(process.env.TELOA_NODE_ENDPOINT!) : undefined
const origin = address
  ? new URL(address.origin.replace(/^ws/, 'http'))
  : process.env.TELOA_PLATFORM_ORIGIN
    ? new URL(process.env.TELOA_PLATFORM_ORIGIN)
    : undefined
const workspace = new NodeWorkspace({
  directory: resolve(process.env.TELOA_NODE_WORKSPACE ?? '/work'),
  kind: 'container',
})
const child = fork(fileURLToPath(new URL('../cli.js', import.meta.url)), [mode], {
  uid: Number(account[2]),
  gid: Number(account[3]),
  serialization: 'advanced',
  env: {
    ...process.env,
    HOME: account[5],
    USER: 'node',
    LOGNAME: 'node',
    TELOA_TEAM_TERMINAL_BRIDGE: '1',
  },
  stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
})
const post: Post = (message, done) => {
  if (child.connected) child.send(message, (err) => done?.(err))
  else done?.(Error('terminal_disconnected'))
}
const sockets = new Map<string, ContainerSocket>(),
  controls = new Set<string>()
let terminals: NodeTerminals | undefined
child.on('message', (raw) => {
  try {
    if (!validEnvelope(raw)) throw Error()
    if (raw.kind === 'identity') {
      const key = createPrivateKey(raw.key)
      if (terminals || publicIdentity(key) !== pairing.nodeKey) throw Error()
      terminals = new NodeTerminals(workspace, pairing, key)
      return
    }
    if (!terminals) throw Error()
    if (raw.kind === 'stop') {
      terminals.close()
      return
    }
    if (raw.kind === 'control' || raw.kind === 'incoming') {
      if (sockets.has(raw.id) || sockets.size >= 48) throw Error()
      const socket = new ContainerSocket(raw.id, post)
      sockets.set(raw.id, socket)
      socket.once('close', () => {
        sockets.delete(raw.id)
        controls.delete(raw.id)
      })
      if (raw.kind === 'control') {
        controls.add(raw.id)
        terminals.enable(socket, origin)
      } else terminals.accept(raw.ticket, socket)
      return
    }
    const socket = sockets.get(raw.id)
    if (!socket) return
    if (raw.kind === 'close') socket.ended(raw.code, raw.reason)
    else if (controls.has(raw.id)) {
      if (raw.binary) throw Error()
      terminals.handle(socket, commandFrom(raw.body))
    } else socket.emit('message', raw.body, raw.binary)
  } catch {
    if (raw && typeof raw === 'object' && 'id' in raw && typeof raw.id === 'string')
      sockets.get(raw.id)?.terminate()
    else stop()
  }
})
function stop() {
  terminals?.close()
  // The terminal operator and Node have different UIDs. Closing their IPC channel lets
  // the ordinary Node drain its own work without giving the operator CAP_KILL.
  if (child.connected) child.disconnect()
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
child.on('error', () => {
  terminals?.close()
  process.exitCode = 1
})
child.once('exit', (code) => {
  terminals?.close()
  process.exitCode = code ?? 1
})
