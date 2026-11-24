import { z } from 'zod'
import { resourceRef } from '../teams/definitions.ts'
import { scopedPublicKey } from './scoped-input.ts'

export const taskSkillCapability = 'task-skill-read-v1'
export const skillPageCharacters = 4000
const edition = z.strictObject({
  resourceId: z.uuid(),
  version: resourceRef.shape.version,
  digest: z.string().regex(/^[a-f0-9]{64}$/u),
})
export const skillRead = edition.extend({
  step: z.int().min(1).max(100).default(1),
  offset: z.int().min(0).max(32000).default(0),
})
export const skillPassage = skillRead.extend({
  title: z.string().max(240),
  text: z.string().max(2 * skillPageCharacters),
  next: skillRead.pick({ step: true, offset: true }).nullable(),
})
export const signedSkillRead = z.strictObject({ key: scopedPublicKey, call: skillRead })
export type SkillRead = z.infer<typeof skillRead>
export type SkillPassage = z.infer<typeof skillPassage>
