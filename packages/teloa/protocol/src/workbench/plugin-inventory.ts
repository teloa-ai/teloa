import { z } from 'zod'

const identifier = z
  .string()
  .max(160)
  .regex(/^[a-zA-Z0-9_-]+(?::[a-zA-Z0-9_-]+)*$/u)
export const pluginModuleName = z
  .string()
  .max(200)
  .regex(/^(?:@[a-z0-9_-]+\/)?[a-z0-9][a-z0-9_.-]*(?:\/[a-z0-9][a-z0-9_.-]*)*$/u)
const display = z.strictObject({
  title: z.string().max(100).optional(),
  description: z.string().max(220).optional(),
})
export const environmentPlugin = z.strictObject({
  id: identifier,
  module: pluginModuleName.nullable(),
  scope: z.enum(['global', 'standard', 'creator']),
  origin: z.enum(['builtin', 'teloa', 'extra']),
  state: z.enum(['enabled', 'disabled', 'conditional', 'unavailable', 'installed']),
  en: display.optional(),
  zh: display.optional(),
})
export type EnvironmentPlugin = z.infer<typeof environmentPlugin>
export const pluginInventory = z.strictObject({
  creator: z.boolean(),
  rows: z.array(environmentPlugin).max(4096),
})
export type PluginInventory = z.infer<typeof pluginInventory>
export interface PluginObservation {
  current: boolean
  at: string
  inventory: PluginInventory
}
