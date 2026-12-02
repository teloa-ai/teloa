import { z } from 'zod'
import { desktopPort, desktopOperatingSystem } from '../workbench/desktop-open.ts'

export const desktopHostProtocolVersion = 22
export const desktopHostCapability = 'desktop-open-v1'
export const desktopHostOnline = z.strictObject({
  type: z.literal('desktopHostOnline'),
  port: desktopPort,
  operatingSystem: desktopOperatingSystem,
})
export type DesktopHostOnline = z.infer<typeof desktopHostOnline>
