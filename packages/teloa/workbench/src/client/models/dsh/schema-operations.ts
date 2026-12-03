import { providerRetry, retryCodes } from '@teloa/protocol'
export interface SchemaNode {
  type: string
  meta: { default?: unknown; step?: number; min?: number; max?: number }
  value?: string
  list?: SchemaNode[]
  dict?: Record<string, SchemaNode>
  inner?: SchemaNode
}
export interface SettingsSchemaOperations {
  nodeAtPath(node: SchemaNode, path: readonly string[]): SchemaNode | undefined
  getPath(value: unknown, path: readonly string[]): unknown
  validate(node: SchemaNode, value: unknown): string | undefined
}
const node = (type: string, meta: SchemaNode['meta'] = {}): SchemaNode => ({ type, meta })
const literal = (value: string): SchemaNode => ({ ...node('const'), value })
const backoff: SchemaNode = {
  ...node('object'),
  dict: {
    initialDelayMs: node('number', { min: Number.MIN_VALUE, max: 2147483647, default: 500 }),
    maxDelayMs: node('number', { min: Number.MIN_VALUE, max: 2147483647, default: 10000 }),
    jitterRatio: node('number', { min: 0, max: 1, default: 0.1 }),
  },
}
const codes: SchemaNode = {
  ...node('array', { default: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'] }),
  inner: { ...node('union'), list: retryCodes.map(literal) },
}
export const retrySchema: SchemaNode = {
  ...node('union'),
  list: [
    {
      ...node('object'),
      dict: {
        mode: literal('normal'),
        maxRetries: node('number', { min: 0, max: Number.MAX_SAFE_INTEGER, step: 1, default: 5 }),
        retryableCodes: codes,
        backoff,
      },
    },
    { ...node('object'), dict: { mode: literal('always'), backoff } },
  ],
}
export const schemaOperations: SettingsSchemaOperations = {
  nodeAtPath: (root, path) => path.reduce<SchemaNode | undefined>((v, k) => v?.dict?.[k], root),
  getPath: (root, path) =>
    path.reduce<unknown>(
      (v, k) => (typeof v === 'object' && v !== null ? Reflect.get(v, k) : undefined),
      root,
    ),
  validate: (node, value) =>
    (
      node === codes
        ? !Array.isArray(value) || !value.length || new Set(value).size !== value.length
        : !providerRetry.safeParse(value).success
    )
      ? 'Invalid retry policy'
      : undefined,
}
