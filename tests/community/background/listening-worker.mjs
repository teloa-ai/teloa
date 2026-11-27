import { listenForPlatform } from '../../../packages/teloa/node/lib/index.js'

export async function listenForWork(json, node, nodeId) {
  const ready = Promise.withResolvers()
  const listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
    onReady: ready.resolve,
  })
  try {
    await json('PUT', '/api/nodes/' + nodeId + '/connection', { endpoint: listener.endpoint.href })
    await ready.promise
    return listener
  } catch (error) {
    await listener.close()
    throw error
  }
}
