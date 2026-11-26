import { once } from 'node:events'
import { listenForPlatform } from './listener.ts'
import { readFile } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import {
  ControlError,
  makePersonalNodeOffer,
  pairingSchema,
  publicIdentity,
} from '@teloa/protocol/node'
import { NodeJournal, TeloaNode, loadOperationTargets } from './index.ts'
import { NodeWorkspace, type NodeWorkspaceOptions } from './workspace.ts'
if (process.env.TELOA_TEAM_TERMINAL_BRIDGE === '1' && (process.getuid?.() === 0 || !process.send)) {
  throw Error('Team agent requires its ordinary account and the in-container operator')
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    database: {
      type: 'string',
      default:
        process.env.TELOA_NODE_DATABASE ?? join(homedir(), '.teloa', 'node', 'journal.sqlite'),
    },
    pairing: { type: 'string', default: process.env.TELOA_NODE_PAIRING },
    'platform-origin': { type: 'string', default: process.env.TELOA_PLATFORM_ORIGIN },
    'tls-cert': { type: 'string', default: process.env.TELOA_NODE_CERT },
    'tls-key': { type: 'string', default: process.env.TELOA_NODE_TLS_KEY },
    endpoint: { type: 'string', default: process.env.TELOA_NODE_ENDPOINT },
    workspace: { type: 'string', default: process.env.TELOA_NODE_WORKSPACE ?? process.cwd() },
    name: { type: 'string', default: process.env.TELOA_NODE_NAME },
    'platform-host': { type: 'boolean', default: process.env.TELOA_NODE_PLATFORM_HOST === '1' },
    kind: { type: 'string', default: process.env.TELOA_NODE_KIND ?? 'computer' },
    'dsh-home': {
      type: 'string',
      default: process.env.TELOA_DSH_HOME ?? join(homedir(), '.teloa', 'node', 'dsh'),
    },
    'model-key-file': { type: 'string', default: process.env.TELOA_MODEL_KEY_FILE },
    'model-key-env': { type: 'string', default: process.env.TELOA_MODEL_KEY_ENV },
  },
})
const command = positionals[0]
if (
  !['identity', 'pairing-info', 'connect', 'listen', 'prepare-voice'].includes(command ?? '') ||
  positionals.length !== 1
)
  throw new Error(
    'Use identity, pairing-info, prepare-voice, connect or listen with the Node settings',
  )
function workspaceOptions(): NodeWorkspaceOptions {
  const kind = values.kind
  if (kind !== 'computer' && kind !== 'container' && kind !== 'server')
    throw new Error('Use computer, container or server for --kind')
  return {
    directory: resolve(values.workspace!),
    kind,
    ...(values.name ? { name: values.name } : {}),
    platformHost: values['platform-host'],
  }
}
const speechDirectory = join(dirname(resolve(values.database!)), 'speech')
async function prepareVoice() {
  const { prepareLocalSpeech } = await import('@teloa/node-dsh-adapter/speech')
  const stop = new AbortController(),
    abort = () => stop.abort()
  process.once('SIGINT', abort)
  process.once('SIGTERM', abort)
  try {
    await prepareLocalSpeech(speechDirectory, stop.signal)
    console.log('本地语音模型已就绪。')
  } finally {
    process.off('SIGINT', abort)
    process.off('SIGTERM', abort)
  }
}
const journal = command === 'prepare-voice' ? undefined : new NodeJournal(values.database!)
try {
  if (!journal) await prepareVoice()
  else if (command === 'identity')
    console.log(JSON.stringify({ nodeKey: publicIdentity(journal.key) }))
  else if (command === 'pairing-info') {
    const profile = await new NodeWorkspace(workspaceOptions()).profile()
    console.log(JSON.stringify(makePersonalNodeOffer(journal.key, hostname(), profile)))
  } else {
    const pairingJson = process.env.TELOA_NODE_PAIRING_JSON
    if (!values.endpoint || (!values.pairing && !pairingJson))
      throw new Error('Set an explicit WS/WSS --endpoint and its --pairing file')
    if (values.pairing && pairingJson) throw new Error('Choose a single Node pairing source')
    const endpoint = new URL(values.endpoint)
    if (
      endpoint.protocol === 'ws:' &&
      !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
    )
      console.warn('此配对使用明文 WS。沿途设备可能读取或篡改控制消息和终端数据。')
    const pairing = pairingSchema.parse(
      JSON.parse(values.pairing ? await readFile(values.pairing, 'utf8') : pairingJson!),
    )
    if (pairing.nodeKey !== publicIdentity(journal.key))
      throw new Error('Pairing does not match this Node identity')
    const file = values['model-key-file'],
      variable = values['model-key-env']
    if (file && variable) throw new Error('Choose a single model credential source')
    const { createDshDriver } = await import('@teloa/node-dsh-adapter')
    const run = createDshDriver({
      workspace: resolve(values.workspace!),
      home: resolve(values['dsh-home']!),
      modelKey: async () =>
        file
          ? (await readFile(file, 'utf8')).trim()
          : variable
            ? (process.env[variable] ?? '')
            : '',
    })
    const toolsFile = process.env.TELOA_NODE_TOOLS_FILE
    const speech = pairing.binding.teamId
      ? undefined
      : (await import('@teloa/node-dsh-adapter/speech')).localSpeech(speechDirectory)
    const node = new TeloaNode(
      journal,
      pairing,
      run,
      toolsFile ? await loadOperationTargets(toolsFile) : undefined,
      workspaceOptions(),
      speech,
      (await import('@teloa/node-dsh-adapter/office')).localOffice(),
      process.env.TELOA_TEAM_SKILL_RECEIPT_DIRECTORY,
    )
    const shutdown = new AbortController()
    const stop = () => shutdown.abort()
    process.once('SIGTERM', stop)
    process.once('SIGINT', stop)
    const supervised = pairing.binding.teamId && process.env.TELOA_TEAM_TERMINAL_BRIDGE === '1'
    if (supervised) {
      process.once('disconnect', stop)
      if (!process.connected) stop()
    }
    let retry = 250
    try {
      if (command === 'listen') {
        const cert = values['tls-cert'],
          key = values['tls-key']
        if (Boolean(cert) !== Boolean(key))
          throw Error('Supply both the listener certificate and its key')
        const listener = await listenForPlatform(node, endpoint, {
          ...(cert && key ? { tls: { cert: await readFile(cert), key: await readFile(key) } } : {}),
          ...(values['platform-origin']
            ? { platformOrigin: new URL(values['platform-origin']) }
            : {}),
          onReady: () => console.log('Teloa Node paired and ready'),
        })
        try {
          if (!shutdown.signal.aborted) await once(shutdown.signal, 'abort')
        } finally {
          await listener.close()
        }
      } else
        while (!shutdown.signal.aborted) {
          try {
            await node.connect(
              values.endpoint,
              () => {
                retry = 250
                console.log('Teloa Node paired and ready')
              },
              shutdown.signal,
            )
          } catch (error) {
            if (shutdown.signal.aborted) break
            if (error instanceof ControlError) throw error
            const code = (error as NodeJS.ErrnoException).code
            if (
              !code ||
              ![
                'ECONNREFUSED',
                'ECONNRESET',
                'ETIMEDOUT',
                'EHOSTUNREACH',
                'ENETUNREACH',
                'ENOTFOUND',
                'EAI_AGAIN',
                'EPIPE',
              ].includes(code)
            )
              throw error
          }
          await delay(retry, undefined, { signal: shutdown.signal }).catch(() => {})
          retry = Math.min(10000, retry * 2)
        }
    } finally {
      process.off('SIGTERM', stop)
      process.off('SIGINT', stop)
      if (supervised) process.off('disconnect', stop)
      await node.stop()
    }
  }
} finally {
  journal?.close()
}
