import { createHash } from 'node:crypto'
import type { ToolIdentity } from '../workbench/background.ts'

import { canonicalJson } from '../canonical-json.ts'
export { canonicalJson } from '../canonical-json.ts'

export function operationDigest(call: {
  operationId: string
  executionId: string
  environmentId: string
  grantId: string
  identity: ToolIdentity
  parameters: Record<string, unknown>
}) {
  return createHash('sha256').update(canonicalJson(call)).digest('hex')
}
