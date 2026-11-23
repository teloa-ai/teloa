import { z } from 'zod'
import { materialId } from '../materials/index.ts'
import {
  teamPackage,
  type TeamResource,
  type TeamHandoffRule,
  type PortablePresentation,
} from './definitions.ts'

export const exportMaterialEdition = z.strictObject({
  documentId: materialId,
  version: z.int().positive(),
})
const portableText = (s: string) => !s.includes('\0') && !/[\uD800-\uDFFF]/u.test(s)
export const teamExportInput = z.strictObject({
  title: teamPackage.shape.title.refine(portableText),
  description: teamPackage.shape.description.refine(portableText),
  version: teamPackage.shape.version.max(64),
  materials: z.array(exportMaterialEdition).max(512),
})
export const teamExportDownload = teamExportInput.extend({
  digest: z.string().regex(/^[a-f0-9]{64}$/),
})
export type TeamExportInput = z.infer<typeof teamExportInput>
export type ExportMaterialEdition = z.infer<typeof exportMaterialEdition>
export type ExportMaterialOption = ExportMaterialEdition & { title: string; digest: string }
export interface TeamExportPreview {
  presentations?: PortablePresentation[]
  handoffs?: TeamHandoffRule[]
  source: string
  key: string
  version: string
  title: string
  bytes: number
  digest: string
  filename: string
  resources: (TeamResource & { digest: string })[]
}
