import { randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'
import {
  checkToolIsolation,
  toolRuntimeImage,
} from '../../packages/teloa/tool-executor/lib/index.js'

const { values } = parseArgs({
  options: {
    'docker-socket': { type: 'string', default: '/var/run/docker.sock' },
    image: {
      type: 'string',
      default: toolRuntimeImage,
    },
  },
})
const stop = new AbortController()
process.once('SIGINT', () => stop.abort())
process.once('SIGTERM', () => stop.abort())
try {
  const result = await checkToolIsolation(
    { socketPath: values['docker-socket'], image: values.image, installationId: randomUUID() },
    stop.signal,
  )
  console.log(JSON.stringify(result))
} catch (error) {
  console.error(error.code ?? 'executor/unavailable')
  process.exitCode = 1
}
