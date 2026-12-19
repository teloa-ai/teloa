import { join } from 'node:path'
import { WorkError } from '@teloa/contract'
import type { TeloaWorkPort } from '../src/index.ts'
import type { NotificationAdapter } from '../src/core/notify.ts'
import type { TeloaExtensionHandler } from '../src/server.ts'

export function createFakeWorkPort(options: {
  owner?: string
  runtimeRoot: string
  dispatch?: (endpoint: string, payload: unknown, signal: AbortSignal) => Promise<unknown>
  broadcast?: { add: (adapter: NotificationAdapter) => () => void }
  install?: (recipe: { package: string; version: string; integrity: string }) => Promise<string>
}) {
  const extensions = new Map<string, TeloaExtensionHandler>()
  const work: TeloaWorkPort = {
    owner: options.owner ?? 'local:teloa-owner',
    runtimeRoot: options.runtimeRoot,
    invoke: (endpoint, payload, signal) =>
      options.dispatch
        ? options.dispatch(endpoint, payload, signal)
        : Promise.resolve(endpoint === 'roles/list' || endpoint === 'groups/list' ? [] : undefined),
    attachExtension(endpoints, handler) {
      for (const ep of endpoints) {
        if (extensions.has(ep)) {
          throw new WorkError('teloa/conflict', `Extension endpoint already mounted: ${ep}`)
        }
      }
      for (const ep of endpoints) extensions.set(ep, handler)
      return () => {
        for (const ep of endpoints) {
          if (extensions.get(ep) === handler) extensions.delete(ep)
        }
      }
    },
    notifications: {
      addAdapter: adapter => (options.broadcast ? options.broadcast.add(adapter) : () => {}),
    },
    packages: {
      install: options.install ?? (async () => join(options.runtimeRoot, 'sdk')),
    },
  }

  return {
    work,
    dispatchExtension(endpoint: string, payload: unknown, signal: AbortSignal) {
      const handler = extensions.get(endpoint)
      if (!handler) return undefined
      return handler(endpoint, payload, signal)
    },
  }
}
