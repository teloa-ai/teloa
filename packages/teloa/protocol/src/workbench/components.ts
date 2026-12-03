import type { EnvironmentProfile } from './environments.ts'
import { z } from 'zod'

const version = z
  .string()
  .max(80)
  .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u)
export const installedComponent = z.strictObject({
  name: z
    .string()
    .max(120)
    .regex(/^(?:@[a-z0-9-]+\/)?[a-z0-9][a-z0-9._-]*$/u),
  version,
})
export const runtimeComponents = z.strictObject({
  adapter: installedComponent,
  engine: installedComponent.nullable(),
})
export const nodeComponents = z.strictObject({
  nodeVersion: version,
  runtime: runtimeComponents.nullable(),
})
export type RuntimeComponents = z.infer<typeof runtimeComponents>
export type NodeComponents = z.infer<typeof nodeComponents>
export type ModuleState = 'pending' | 'loading' | 'active' | 'failed' | 'disposed' | 'unregistered'
export type PlatformModule = { name: string; state: ModuleState }
export interface ComponentTarget {
  nodeId: string
  environmentId: string
  name: string | null
  kind?: EnvironmentProfile['kind'] | null
  teamId: string | null
  teamName: string | null
  online: boolean
  revoked: boolean
  observation: { current: boolean; at: string; components: NodeComponents } | null
}
export interface DeploymentComponents {
  platform: {
    version: string
    framework: z.infer<typeof installedComponent>
    modules: PlatformModule[]
  }
  targets: ComponentTarget[]
}
