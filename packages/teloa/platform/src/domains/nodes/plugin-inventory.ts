import { randomUUID } from 'node:crypto'
import type { WebSocket } from 'ws'
import { pluginInventory, type PluginInventory } from '@teloa/protocol'
import { pluginPageSize, type PluginInventoryPage } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { NodeReadRequests } from './read-requests.ts'

export class PluginInventoryReads extends NodeReadRequests<
  { scan: string; offset: number },
  PluginInventoryPage
> {
  constructor() {
    super((id, query) => ({ type: 'pluginInventoryQuery', id, ...query }), {
      busy: 'plugin_inventory_busy',
      unsupported: 'plugin_inventory_unsupported',
      timeout: 'plugin_inventory_timeout',
    })
  }
  private readonly reads = new WeakMap<WebSocket, Promise<boolean>>()
  refresh(socket: WebSocket, save: (inventory: PluginInventory) => Promise<boolean>) {
    let active = this.reads.get(socket)
    if (!active) {
      active = this.pages(socket)
        .then(save)
        .finally(() => this.reads.delete(socket))
      this.reads.set(socket, active)
    }
    return active
  }
  private async pages(socket: WebSocket) {
    const scan = randomUUID()
    const page = (offset: number) => this.request(socket, { scan, offset })
    const first = await page(0)
    const rows: PluginInventory['rows'] = []
    let current = first
    for (;;) {
      if (
        current.scan !== scan ||
        current.offset !== rows.length ||
        current.total !== first.total ||
        current.creator !== first.creator ||
        current.rows.length !== Math.min(pluginPageSize, first.total - rows.length) ||
        (!current.creator && current.rows.some((row) => row.scope === 'creator'))
      )
        throw new HttpError(409, 'plugin_inventory_changed')
      rows.push(...current.rows)
      if (rows.length === first.total)
        return pluginInventory.parse({ creator: first.creator, rows })
      current = await page(rows.length)
    }
  }
}
