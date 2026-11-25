import { z } from 'zod'
import { validSkillPath } from './local-skills.ts'

const identifier = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
const operation = z.strictObject({
  application: z.string().regex(/^[a-z][a-z0-9._-]{0,95}\/[a-z][a-z0-9._-]{0,95}$/),
  operation: z.string().regex(/^[a-z][a-z0-9._-]{0,95}$/),
})
export const programManifestFile = 'teloa.skill-program.json'
const utf8 = new TextEncoder()
export function validProgramFilePath(name: string) {
  if (!validSkillPath(name) || name !== name.normalize('NFC') || utf8.encode(name).length > 240)
    return false
  const parts = name.split('/')
  if (parts.some((part) => part.startsWith('.teloa-') || utf8.encode(part).length > 100))
    return false
  return utf8.encode(name.slice(0, Math.max(0, name.lastIndexOf('/')))).length <= 155
}
export const skillProgramManifest = z.strictObject({
  format: z.literal('teloa.skill-program/v1'),
  runtime: z.literal('node'),
  scripts: z
    .array(
      z.strictObject({
        id: identifier,
        entry: z.string().refine((name) => validProgramFilePath(name) && name.endsWith('.mjs')),
        applications: z
          .array(operation)
          .max(32)
          .refine(
            (operations) =>
              new Set(operations.map((op) => op.application + '/' + op.operation)).size ===
              operations.length,
          ),
      }),
    )
    .min(1)
    .max(32)
    .refine((scripts) => new Set(scripts.map((s) => s.id)).size === scripts.length),
})
export type SkillProgramManifest = z.infer<typeof skillProgramManifest>
export interface TeamProgramManifest {
  versionId: string
  digest: string
  manifest: SkillProgramManifest | null
}
