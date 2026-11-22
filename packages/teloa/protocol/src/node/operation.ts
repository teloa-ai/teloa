import { createHash } from 'node:crypto'
import type { ToolIdentity } from '../workbench/background.ts'

/** Both sides hash the entire immutable call. Object insertion order and JSONB key ordering may differ. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']'
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return (
      '{' +
      Object.keys(record)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonicalJson(record[key]))
        .join(',') +
      '}'
    )
  }
  const result = JSON.stringify(value)
  if (result === undefined) throw new Error('Expected a JSON value')
  return result
}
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
