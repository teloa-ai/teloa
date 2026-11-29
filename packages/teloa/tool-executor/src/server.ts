import { parseArgs } from 'node:util'
import { isAbsolute } from 'node:path'
import {
  localSkillReceipt,
  publicIdentity,
  teamSkillHostPin,
  type SkillHostStatus,
} from '@teloa/protocol/node'
import { SkillReceiptStore } from './skill-receipts.ts'
import { listenForSkillReceipts } from './receipt-listener.ts'
import { listenForSkillRuns } from './run-listener.ts'
import { checkToolIsolation } from './check.ts'
import { createContainerExecutor, toolRuntimeImage } from './containers.ts'
import { stageApplicationPackage } from './application-archives.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    state: { type: 'string' },
    'socket-dir': { type: 'string' },
    'docker-socket': { type: 'string' },
    file: { type: 'string' },
  },
})
if (positionals.length !== 1 || !values.state)
  throw Error('Use identity --state <private executor directory>')
const runs = positionals[0] === 'serve-scripts'
if (!runs && values['docker-socket']) throw Error('Only serve-scripts uses Docker')
if (positionals[0] !== 'prepare-package' && values.file)
  throw Error('Only prepare-package accepts a file')
if (positionals[0] === 'prepare-package' && !values['socket-dir']) {
  if (!values.file || (values.file === '-' && process.stdin.isTTY))
    throw Error('Provide a package with --file <archive.tgz> or pipe its bytes using --file -')
  const source = values.file === '-' ? process.stdin : values.file
  console.log(JSON.stringify(await stageApplicationPackage(values.state, source)))
} else if (positionals[0] === 'identity' && !values['socket-dir']) {
  const receipts = new SkillReceiptStore(values.state)
  try {
    console.log(JSON.stringify({ executorKey: publicIdentity(receipts.key) }))
  } finally {
    receipts.close()
  }
} else if ((positionals[0] === 'serve-receipts' || runs) && values['socket-dir']) {
  if (process.stdin.isTTY) throw Error('Supply the platform registration receipt on standard input')
  const contents: Buffer[] = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > localSkillReceipt.requestBytes) throw Error('Registration receipt too large')
    contents.push(chunk)
  }
  const pin = teamSkillHostPin.parse(JSON.parse(Buffer.concat(contents).toString('utf8')))
  const stop = new AbortController()
  const interrupt = () => stop.abort()
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  let scripts: Awaited<ReturnType<typeof listenForSkillRuns>> | undefined
  let driver: ReturnType<typeof createContainerExecutor> | undefined
  let isolationCheckedAt: string | undefined
  const readStatus = async (signal: AbortSignal): Promise<SkillHostStatus> => {
    if (!runs) return { mode: 'receipts-only' }
    if (!scripts || !driver || !isolationCheckedAt) return { mode: 'isolation-unavailable' }
    try {
      await driver.inspectRuntime(AbortSignal.any([signal, stop.signal]))
      return { mode: 'scripts', isolationCheckedAt }
    } catch {
      return { mode: 'isolation-unavailable' }
    }
  }
  const listener = await listenForSkillReceipts(values.state, values['socket-dir'], pin, readStatus)
  try {
    if (runs) {
      const socketPath = values['docker-socket'] ?? '/var/run/docker.sock'
      if (!isAbsolute(socketPath)) throw Error('Specify a local Docker socket')
      const options = {
        socketPath,
        image: toolRuntimeImage,
        installationId: pin.binding.platformId,
      }
      await checkToolIsolation(options, stop.signal)
      isolationCheckedAt = new Date().toISOString()
      driver = createContainerExecutor(options)
      scripts = await listenForSkillRuns(values.state, values['socket-dir'], pin, driver)
    }
    if (!stop.signal.aborted) {
      console.log(JSON.stringify({ ready: true }))
      await new Promise<void>((resolve) =>
        stop.signal.addEventListener('abort', () => resolve(), { once: true }),
      )
    }
  } finally {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
    try {
      await scripts?.close()
    } finally {
      try {
        await driver?.dispose()
      } finally {
        await listener.close()
      }
    }
  }
} else {
  throw Error(
    'Use identity, prepare-package, serve-receipts or serve-scripts with the private executor state',
  )
}
