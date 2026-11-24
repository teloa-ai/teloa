import { z } from 'zod'
import { installedModelName, localModelPage, modelOrigin } from '../models/local-inventory.ts'

export const localModelInventoryCapability = 'local-model-inventory-v1'
export const localModelQuery = z.strictObject({
  type: z.literal('localModelQuery'),
  id: z.uuid(),
  address: modelOrigin,
  after: installedModelName.nullable(),
})
export const localModelResponse = z.strictObject({
  type: z.literal('localModelResponse'),
  id: z.uuid(),
  result: z.union([
    localModelPage,
    z.strictObject({
      error: z.enum([
        'model_inventory_busy',
        'model_service_unavailable',
        'model_service_denied',
        'invalid_model_inventory',
      ]),
    }),
  ]),
})
export type LocalModelQuery = z.infer<typeof localModelQuery>
export type LocalModelResponse = z.infer<typeof localModelResponse>
