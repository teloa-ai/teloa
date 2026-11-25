import { z } from 'zod'
import type { GroupQuotedMessage, GroupReactionSummary } from './group-interactions.ts'
import { groupFileLimit, type SharedGroupFile } from './group-files.ts'

const name = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine((value) => !value.includes('\0'))
const memberIds = z
  .array(z.uuid())
  .max(200)
  .refine((ids) => new Set(ids).size === ids.length)
export const newDiscussionGroup = z
  .strictObject({
    requestId: z.uuid(),
    name,
    employeeIds: memberIds,
    coordinatorId: z.uuid().nullable().default(null),
  })
  .refine(
    (input) =>
      input.employeeIds.length > 0 &&
      (!input.coordinatorId || input.employeeIds.includes(input.coordinatorId)),
  )
export const groupSettingsChange = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  change: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('history'), enabled: z.boolean() }),
    z.strictObject({
      kind: z.literal('settings'),
      name,
      historyVisible: z.boolean(),
      employeeIds: memberIds,
      coordinatorId: z.uuid().nullable(),
    }),
    z.strictObject({ kind: z.literal('member'), employeeId: z.uuid(), active: z.boolean() }),
    z.strictObject({ kind: z.literal('coordinator'), employeeId: z.uuid().nullable() }),
    z.strictObject({ kind: z.literal('name'), name }),
  ]),
})
const materialRef = z.strictObject({ documentId: z.uuid(), version: z.int().positive() })
export const groupPost = z
  .strictObject({
    requestId: z.uuid(),
    body: z
      .string()
      .trim()
      .max(16000)
      .refine((value) => !value.includes('\0')),
    replyToMessageId: z.uuid().optional(),
    attachments: z.array(materialRef).max(12).default([]),
    files: z
      .array(z.uuid())
      .max(groupFileLimit)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
  })
  .refine((v) => !!v.body || !!v.attachments.length || !!v.files?.length)
  .refine((v) => !v.files?.length || v.attachments.length + v.files.length <= groupFileLimit)
  .refine(
    (v) =>
      new Set(v.attachments.map((x) => x.documentId + ':' + x.version)).size ===
      v.attachments.length,
  )
const position = z.string().regex(/^(?:0|[1-9][0-9]{0,17})$/)
export const groupReaderQuery = z.strictObject({ asEmployee: z.uuid().optional() })
export const groupHistoryQuery = z
  .strictObject({
    asEmployee: z.uuid().optional(),
    after: position.optional(),
    before: position.optional(),
    throughMessage: z.uuid().optional(),
    q: z
      .string()
      .trim()
      .max(240)
      .refine((v) => !v.includes('\0'))
      .default(''),
    limit: z.coerce.number().int().min(1).max(100).default(40),
  })
  .refine(
    (v) =>
      [v.after, v.before, v.throughMessage].filter(Boolean).length <= 1 &&
      !(v.throughMessage && v.q),
  )
export const groupTaskReference = z.strictObject({
  requestId: z.uuid(),
  taskId: z.uuid(),
  messageId: z.uuid(),
})
export type NewDiscussionGroup = z.infer<typeof newDiscussionGroup>
export type GroupSettingsChange = z.infer<typeof groupSettingsChange>
export type GroupPost = z.infer<typeof groupPost>
export type GroupHistoryQuery = z.infer<typeof groupHistoryQuery>
export type GroupTaskReference = z.infer<typeof groupTaskReference>
export interface GroupParticipant {
  id: string
  name: string
  teamId: string
  teamName: string
}
export interface GroupSummary {
  folderId?: string | null
  id: string
  name: string
  historyVisible: boolean
  coordinatorId: string | null
  revision: number
}
export interface GroupDetail extends GroupSummary {
  members: GroupParticipant[]
}
export interface GroupAttachment {
  id: string
  documentId: string
  version: number
  title: string
  digest: string
}
export interface GroupMessage {
  id: string
  position: string
  body: string
  author: { kind: 'owner' | 'employee'; id: string; name: string | null }
  createdAt: string
  attachments: GroupAttachment[]
  files?: SharedGroupFile[]
  hasWithdrawnFile?: boolean
  replyTo?: GroupQuotedMessage | null
  reactions?: GroupReactionSummary[]
}
export interface GroupHistoryPage {
  messages: GroupMessage[]
  hasMore: boolean
}
