import { renderReview } from '../team-editions/review-renderer.tsx'
import { HardwareDevicesSettings } from '../../../packages/teloa/workbench/src/client/conditional-settings/HardwareDevicesSettings.tsx'
import { MiniMaxVoiceSettings } from '../../../packages/teloa/workbench/src/client/conditional-settings/MiniMaxVoiceSettings.tsx'
import { EmployeeComputerPage } from '../../../packages/teloa/workbench/src/client/employee-computer/EmployeeComputerPage.tsx'
import type {
  HardwareDevicesApi,
  HardwareConnectionStatus,
  PairingJob,
} from '../../../packages/teloa/workbench/src/client/conditional-settings/hardware-devices-api.ts'
import type {
  VoiceServiceApi,
  VoiceServiceSettings,
} from '../../../packages/teloa/workbench/src/client/conditional-settings/voice-service-api.ts'
import type { EmployeeComputerDisplay } from '../../../packages/teloa/workbench/src/client/employee-computer/employee-computer-display.ts'

const calls: string[] = []
const employee = {
  id: 'sample-employee',
  name: '值班员工',
  state: 'active',
  duty: '核对记录',
  scopes: ['team'],
}
const connection: HardwareConnectionStatus = {
  available: true,
  configured: true,
  writable: true,
  state: 'idle',
  authorization: { enabled: false, grantVersion: 1, scopes: [], assistantName: 'Teloa 助手' },
}
let pairing: PairingJob | null = null
let pairingNumber = 0
function deviceAction(action: string) {
  calls.push(action)
  return Promise.resolve(connection)
}
const hardware: HardwareDevicesApi = {
  status: async () => connection,
  save: () => deviceAction('save-endpoint'),
  enable: () => deviceAction('enable'),
  test: () => deviceAction('test'),
  revoke: () => deviceAction('revoke'),
  direct: {
    status: async () => ({
      enabled: true,
      devices: [],
      helper: { script: '/fixture/paired device.py', socket: '/fixture/device.sock' },
    }),
    pairing: async () => pairing,
    begin: async (allowApprovals) => {
      calls.push('begin:' + allowApprovals)
      pairing = {
        id: 'sample-pair-' + ++pairingNumber,
        state: 'awaiting-device',
        expiresAt: Date.now() + 300000,
        allowApprovals,
        host: 'example.invalid',
        serverName: 'fixture',
      }
      return pairing
    },
    cancel: async (id) => {
      calls.push('cancel:' + id)
      pairing = null
      return null
    },
    revoke: async (id) => {
      calls.push('revoke:' + id)
    },
  },
}
const voiceStatus: VoiceServiceSettings = {
  providerId: 'minimax',
  configured: false,
  writable: true,
  secure: true,
  model: 'sample',
  voiceId: 'male-qn-qingse',
  providers: [
    {
      id: 'minimax',
      name: 'MiniMax',
      configured: false,
      model: 'sample',
      voiceId: 'male-qn-qingse',
    },
    {
      id: 'openai',
      name: 'OpenAI',
      configured: false,
      model: 'sample-speech',
      voiceId: 'sample-voice',
    },
  ],
  asr: { providerId: 'sensevoice-local', configured: false },
}
const voice: VoiceServiceApi = {
  status: async () => voiceStatus,
  save: async () => {
    calls.push('save-voice')
    return voiceStatus
  },
  test: async () => {
    calls.push('test-voice')
    throw new Error('No service connected')
  },
}
function show(panel: 'hardware' | 'voice' | 'computer', computer?: EmployeeComputerDisplay) {
  if (panel === 'hardware') return renderReview(<HardwareDevicesSettings api={hardware} />)
  if (panel === 'voice')
    return renderReview(
      <MiniMaxVoiceSettings
        api={voice}
        openLocalRecognition={() => {
          calls.push('local-recognition')
        }}
      />,
    )
  renderReview(
    <EmployeeComputerPage
      role={employee}
      computer={computer}
      loading={false}
      retry={() => calls.push('retry')}
      back={() => calls.push('back')}
      talk={async (id) => {
        calls.push('chat:' + id)
        return true
      }}
      openEmployee={(id) => calls.push('profile:' + id)}
      scopes={{ team: '工作团队' }}
    />,
  )
}
Object.assign(window, { optionalSettingsFixture: { show, calls } })
