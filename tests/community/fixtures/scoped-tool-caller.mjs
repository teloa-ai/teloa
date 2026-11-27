import { scopedToolCaller } from '../../../packages/teloa/node-dsh-adapter/lib/scoped-tool-bridge.js'

// Keep the same IPC listeners as an idle DSH plugin. No other work holds this process open.
const ctx = { effect: (install) => install() }
const signal = new AbortController().signal
await Promise.all(
  process.argv.slice(2).map(async (name) => {
    const call = scopedToolCaller(
      ctx,
      name + ':',
      'Read unavailable',
      (value) => (typeof value === 'string' ? value : undefined),
      name === 'timeout' ? 250 : 5000,
    )
    try {
      const value = await call({ name }, signal)
      process.send({ name, value })
    } catch (error) {
      process.send({ name, error: error.message })
    }
  }),
)
