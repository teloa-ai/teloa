import { z } from 'zod'
import { environmentPlugin } from '../workbench/plugin-inventory.ts'

export const pluginInventoryCapability = 'plugin-inventory-v1'
// Twelve rows including both display languages always fit one control frame.
export const pluginPageSize = 12
export const pluginInventoryQuery = z.strictObject({
  type: z.literal('pluginInventoryQuery'),
  id: z.uuid(),
  scan: z.uuid(),
  offset: z.int().min(0).max(4095),
})
export const pluginInventoryPage = z.strictObject({
  scan: z.uuid(),
  offset: z.int().min(0).max(4095),
  creator: z.boolean(),
  total: z.int().min(0).max(4096),
  rows: z.array(environmentPlugin).max(pluginPageSize),
})
export type PluginInventoryPage = z.infer<typeof pluginInventoryPage>
export const pluginInventoryReply = z.strictObject({
  type: z.literal('pluginInventoryReply'),
  id: z.uuid(),
  result: z.union([
    pluginInventoryPage,
    z.strictObject({ error: z.literal('plugin_inventory_unavailable') }),
  ]),
})
