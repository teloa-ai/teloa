import { z } from 'zod'

export const privateShellName = z.enum(['bash', 'pwsh', 'exec_command', 'write_stdin'])
export const privateFileToolName = z.enum(['read', 'write', 'edit', 'apply_patch'])
export const privateToolDetailName = z.union([privateShellName, privateFileToolName])
export const shellDetailPageSize = 4096
export const shellDetailSource = z.strictObject({
  conversationId: z.uuid(),
  messageId: z.uuid(),
  executionId: z.uuid(),
  position: z.int().positive().max(2147483647),
  name: privateToolDetailName,
  offset: z.int().nonnegative(),
})
export const shellDetailPage = z
  .strictObject({
    input: z.string().max(shellDetailPageSize),
    output: z.string().max(shellDetailPageSize),
    next: z.int().positive().nullable(),
  })
  .refine((p) => p.input.length + p.output.length <= shellDetailPageSize)
export const shellDetailResponse = shellDetailSource
  .extend({ page: shellDetailPage })
  .refine(
    ({ page, offset }) =>
      page.next === null ||
      (page.next > offset && page.next === offset + page.input.length + page.output.length),
  )
export function matchesShellSource(expected: ShellDetailSource, actual: ShellDetailSource) {
  return (
    expected.conversationId === actual.conversationId &&
    expected.messageId === actual.messageId &&
    expected.executionId === actual.executionId &&
    expected.position === actual.position &&
    expected.name === actual.name &&
    expected.offset === actual.offset
  )
}
export type ShellDetailSource = z.infer<typeof shellDetailSource>
export type ShellDetailPage = z.infer<typeof shellDetailPage>
