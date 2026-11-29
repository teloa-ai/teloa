import { until } from './compose-project.mjs'

/** Observe the real EventSource, including its server-assigned subscription, in each test tab. */
export function observeBrowserStreams() {
  const sources = new Set()
  const activity = { sent: 0, last: {}, received: {} }
  const describe = (message) => ({
    kind: message.kind,
    sender: message.sender,
    at: Date.now(),
    foreground: message.foreground,
    cursor: message.cursor,
  })
  globalThis.workbenchStreamActivity = () => ({
    ...activity,
    visibility: globalThis.document.visibilityState,
    now: Date.now(),
    sources: [...sources].map((s) => ({
      state: s.readyState,
      subscription: new URL(s.url).searchParams.get('subscription'),
    })),
  })
  const NativeSource = globalThis.EventSource
  globalThis.EventSource = class extends NativeSource {
    constructor(...args) {
      super(...args)
      sources.add(this)
    }
    close() {
      sources.delete(this)
      super.close()
    }
  }
  globalThis.workbenchStreams = () =>
    [...sources]
      .filter((source) => source.readyState === NativeSource.OPEN)
      .map((source) => new URL(source.url).searchParams.get('subscription'))
  globalThis.workbenchPresence = 0
  const NativeChannel = globalThis.BroadcastChannel
  globalThis.BroadcastChannel = class extends NativeChannel {
    constructor(name) {
      super(name)
      if (name.startsWith('teloa-workbench:'))
        this.addEventListener('message', ({ data }) => {
          if (data.kind === 'hello' || data.kind === 'presence' || data.kind === 'leaving')
            activity.received[data.sender] = describe(data)
        })
    }
    postMessage(message) {
      if (this.name.startsWith('teloa-workbench:')) {
        if (message.kind === 'hello' || message.kind === 'presence') {
          globalThis.workbenchPresence++
          activity.last = describe(message)
        }
        activity.sent++
        if (message.kind === 'leaving' && globalThis.dropWorkbenchDeparture) return
      }
      return super.postMessage(message)
    }
  }
}

export async function findSharedStream(tabs, active, previous, stableMs = 0) {
  let browsers, stableId, since
  try {
    return await until(
      async () => {
        browsers = await Promise.all(
          tabs.map((tab) => tab.evaluate(() => globalThis.workbenchStreams())),
        )
        const ids = browsers.flat()
        const [id] = ids
        if (
          ids.length !== 1 ||
          id === previous ||
          active.size !== 1 ||
          active.values().next().value !== id
        ) {
          stableId = undefined
          return null
        }
        if (stableId !== id) {
          stableId = id
          since = performance.now()
        }
        if (performance.now() - since < stableMs) return null
        return { id, tab: tabs[browsers.findIndex((open) => open.includes(id))] }
      },
      Boolean,
      'one browser and server stream for the current subscription',
      15_000,
    )
  } catch (cause) {
    const activity = await Promise.all(
      tabs.map((tab) => tab.evaluate(() => globalThis.workbenchStreamActivity())),
    )
    throw new Error(
      'Shared stream state ' +
        JSON.stringify({ previous, browsers, server: [...active.values()], activity }),
      { cause },
    )
  }
}
