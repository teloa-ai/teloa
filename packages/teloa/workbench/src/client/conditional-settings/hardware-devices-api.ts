type HardwareScope = 'assistant.send' | 'reply.read' | 'task.prepare'
export type HardwareConnectionStatus =
  | { available: false }
  | {
      available: true
      configured: boolean
      writable: boolean
      state: 'idle' | 'connecting' | 'ready' | 'retrying' | 'failed' | 'stopped'
      authorization: {
        enabled: boolean
        grantVersion: number
        scopes: readonly HardwareScope[]
        assistantName: string
      }
    }
export type PairingJob = {
  id: string
  state: 'awaiting-device' | 'ready' | 'paired' | 'cancelled'
  expiresAt: number
  allowApprovals: boolean
  host: string
  serverName: string
}
export type DirectDeviceStatus = {
  enabled: boolean
  devices: readonly {
    id: string
    status: 'active' | 'revoked'
    grantVersion: number
    assistantSessionId: string
    allowApprovals: boolean
  }[]
  helper: { script: string; socket: string } | null
}
/** Operations supplied by the settings host when its device service is enabled. */
export type HardwareDevicesApi = {
  status(): Promise<HardwareConnectionStatus>
  save(endpoint: string): Promise<HardwareConnectionStatus>
  enable(): Promise<HardwareConnectionStatus>
  test(): Promise<HardwareConnectionStatus>
  revoke(): Promise<HardwareConnectionStatus>
  direct: {
    status(): Promise<DirectDeviceStatus>
    begin(allowApprovals: boolean): Promise<PairingJob | null>
    pairing(id?: string): Promise<PairingJob | null>
    cancel(id: string): Promise<PairingJob | null>
    revoke(bindingId: string): Promise<void>
  }
}
