import { z } from 'zod'
import { fixedMaterialRef, materialContent, materialFormat } from '../materials/index.ts'
import { scopedPublicKey } from './scoped-input.ts'

export const materialToolsCapability = 'scoped-materials-v1'
export const dialogueMaterialByteLimit = 3 * 1024 * 1024
const cursor = z.uuid().optional()
export const materialToolCall = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('list'), after: cursor }),
  z.strictObject({
    kind: z.literal('references'),
    after: z
      .string()
      .regex(/^[0-9a-f-]{36}:[0-9]{10}$/)
      .optional(),
  }),
  z.strictObject({
    kind: z.literal('search'),
    query: z.string().trim().min(1).max(120),
    after: cursor,
  }),
  fixedMaterialRef.extend({
    kind: z.literal('read'),
    offset: z.int().nonnegative().max(512000).default(0),
  }),
  fixedMaterialRef.extend({
    kind: z.literal('revise'),
    title: z.string().trim().min(1).max(240),
    format: materialFormat,
    body: materialContent,
  }),
])
export const signedMaterialCall = z.strictObject({
  key: scopedPublicKey,
  callId: z.uuid(),
  call: materialToolCall,
})
const entry = fixedMaterialRef.extend({ title: z.string(), excerpt: z.string().optional() })
export const materialToolResult = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('list'),
    items: z.array(entry).max(32),
    next: z.uuid().nullable(),
  }),
  z.strictObject({
    kind: z.literal('references'),
    items: z.array(entry).max(32),
    next: z.string().nullable(),
  }),
  entry.extend({
    kind: z.literal('passage'),
    offset: z.int().nonnegative(),
    text: z.string().max(16384),
    next: z.int().nonnegative().nullable(),
  }),
  fixedMaterialRef.extend({ kind: z.literal('saved') }),
])
export type MaterialToolCall = z.infer<typeof materialToolCall>
export type MaterialToolResult = z.infer<typeof materialToolResult>
