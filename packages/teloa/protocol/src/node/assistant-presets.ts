import { z } from 'zod'
import { assistantMode, presetDocument } from '../workbench/conversation-directory.ts'

export const assistantPresetDocumentCapability = 'assistant-preset-document-v1'
export const presetDocumentQuery = z.strictObject({
  type: z.literal('presetDocumentQuery'),
  id: z.uuid(),
  mode: assistantMode,
})
export const presetDocumentResponse = z.strictObject({
  type: z.literal('presetDocumentResponse'),
  id: z.uuid(),
  result: z.union([
    presetDocument,
    z.strictObject({ error: z.enum(['preset_document_unavailable', 'preset_document_busy']) }),
  ]),
})
