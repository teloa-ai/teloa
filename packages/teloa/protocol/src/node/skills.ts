import { z } from 'zod'
import { resourceRef } from '../teams/definitions.ts'
import { localSkillFile, skillDirectoryLimits } from '../teams/local-skills.ts'
import { scopedPublicKey } from './scoped-input.ts'

export const taskSkillCapability = 'task-skill-read-v1'
export const taskSkillDirectoryCapability = 'task-skill-directory-v1'
export const skillPageCharacters = 4000
const edition = z.strictObject({
  resourceId: z.uuid(),
  version: resourceRef.shape.version,
  digest: z.string().regex(/^[a-f0-9]{64}$/u),
})
const position = {
  step: z.int().min(1).max(100).default(1),
  offset: z.int().min(0).max(skillDirectoryLimits.fileBytes).default(0),
  section: z.enum(['files', 'file']).optional(),
  path: localSkillFile.shape.path.optional(),
}
const request = edition.extend(position)
export const skillRead = request.refine(
  (r) =>
    (r.section === 'file') === (r.path !== undefined) && (r.section === undefined || r.step === 1),
)
export const skillPassage = request.extend({
  title: z.string().max(240),
  text: z.string().max(2 * skillPageCharacters),
  encoding: z.enum(['utf8', 'base64', 'json']).optional(),
  next: z.strictObject(position).nullable(),
})
export const signedSkillRead = z.strictObject({ key: scopedPublicKey, call: skillRead })
export type SkillRead = z.infer<typeof skillRead>
export type SkillPassage = z.infer<typeof skillPassage>
