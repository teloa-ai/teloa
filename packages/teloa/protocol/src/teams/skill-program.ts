import { z } from 'zod'
import type { TeamApplicationEntry } from './workbench.ts'
import { mcpToolName } from './mcp.ts'
import type { TeamResource } from './definitions.ts'
import {
  skillProgramPermissionRequest,
  validSkillPath,
  type SkillProgramDecision,
} from './local-skills.ts'

const identifier = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
const operation = z.strictObject({
  application: z.string().regex(/^[a-z][a-z0-9._-]{0,95}\/[a-z][a-z0-9._-]{0,95}$/),
  operation: mcpToolName,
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
export interface ProgramApplicationReference {
  reference: string
  installed: Pick<
    TeamApplicationEntry,
    'id' | 'title' | 'version' | 'transport' | 'mcpTransport'
  > | null
  operations: { key: string; declaration: 'read' | 'write' | null }[]
}
export interface TeamProgramInspection extends TeamProgramManifest {
  applications: ProgramApplicationReference[]
}
export const employeeScriptGrantRequest = skillProgramPermissionRequest.extend({
  script: identifier,
  installationRevision: z.int().nonnegative(),
})
export type EmployeeScriptGrantRequest = z.infer<typeof employeeScriptGrantRequest>
export interface EmployeeScriptGrant extends SkillProgramDecision {
  script: string
  installationRevision: number
}
export interface EmployeeScriptGrantReceipt {
  versionId: string
  digest: string
  receipt: EmployeeScriptGrant
  current: EmployeeScriptGrant | null
}

export const scriptApplicationAccount = operation.extend({
  script: identifier,
  versionId: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
})
export const scriptApplicationAccountChoice = scriptApplicationAccount.extend({
  grantId: z.uuid(),
  previousRevision: z.int().nonnegative(),
})
export type ScriptApplicationAccount = z.infer<typeof scriptApplicationAccount>
export type ScriptApplicationAccountChoice = z.infer<typeof scriptApplicationAccountChoice>

export interface ScriptApplicationAccounts {
  state: 'automatic' | 'selected' | 'choose' | 'stale' | 'unavailable'
  revision: number
  grantId: string | null
  options: { grantId: string; accountId: string; name: string }[]
}

/** The existing HTTP adapter has one write endpoint and a receipt lookup on that endpoint. */
export function httpScriptTools(
  definition: Extract<TeamResource, { kind: 'application' }>['definition'],
) {
  if (
    definition.transport !== 'http' ||
    !['none', 'bearer', 'oauth'].includes(definition.authentication)
  )
    return
  const writes = definition.tools.filter((tool) => tool.action === 'write')
  if (writes.length !== 1) return
  const lookup = definition.tools.find(
    (tool) => tool.action === 'read' && tool.key === writes[0]!.lookup,
  )
  return lookup && { write: writes[0]!.key, lookup: lookup.key }
}
