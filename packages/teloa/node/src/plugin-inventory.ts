import { WebSocket } from 'ws'
import { pluginInventory, type PluginInventory } from '@teloa/protocol'
import {
  ControlError,
  encodeControl,
  pluginPageSize,
  type ChatDriver,
  type ControlFrame,
} from '@teloa/protocol/node'

/** Each paired connection reads a consistent snapshot across bounded control frames. */
export class PluginInventoryReads {
  private readonly scans = new WeakMap<
    WebSocket,
    { scan?: string; inventory?: Promise<PluginInventory> }
  >()
  enable(socket: WebSocket) {
    this.scans.set(socket, {})
  }
  async respond(
    socket: WebSocket,
    query: Extract<ControlFrame, { type: 'pluginInventoryQuery' }>,
    read: ChatDriver['readPluginInventory'],
    creator: boolean,
  ) {
    const active = this.scans.get(socket)
    if (!active || !read) throw new ControlError('plugin_inventory_not_negotiated')
    let result: Extract<ControlFrame, { type: 'pluginInventoryReply' }>['result']
    try {
      if (query.offset === 0) {
        active.scan = query.scan
        active.inventory = Promise.resolve()
          .then(() => read(creator))
          .then((value) => pluginInventory.parse(value))
      }
      if (query.scan !== active.scan || !active.inventory) throw Error('expired_scan')
      const inventory = await active.inventory
      if (query.offset > inventory.rows.length || active.scan !== query.scan)
        throw Error('expired_scan')
      result = {
        scan: query.scan,
        offset: query.offset,
        creator: creator && inventory.creator,
        total: inventory.rows.length,
        rows: inventory.rows.slice(query.offset, query.offset + pluginPageSize),
      }
      if (query.offset + result.rows.length === result.total) this.scans.set(socket, {})
    } catch {
      result = { error: 'plugin_inventory_unavailable' }
    }
    if (socket.readyState === WebSocket.OPEN)
      socket.send(encodeControl({ type: 'pluginInventoryReply', id: query.id, result }))
  }
}
