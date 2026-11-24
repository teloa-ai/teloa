import { renderReview } from '../team-editions/review-renderer.tsx'
import {
  EmployeeVoiceCall,
  type VoiceCallTarget,
} from '../../../packages/teloa/workbench/src/client/voice/call/EmployeeVoiceCall.tsx'
import type {
  EmployeeVoiceApi,
  VoiceCall,
} from '../../../packages/teloa/workbench/src/client/voice/call/employee-voice-api.ts'

type Mode = 'unavailable' | 'wait' | 'retry-end'
let number = 0
let finishReadiness: (() => void) | undefined
const events: string[] = []
function show(kind: VoiceCallTarget['kind'], mode: Mode) {
  number += 1
  events.length = 0
  let attempts = 0
  const target: VoiceCallTarget =
    kind === 'assistant'
      ? { kind, name: 'Teloa 助手', contextVersion: 7 }
      : { kind, id: 'fixture-employee', name: '值班员工', version: 2 }
  const call: VoiceCall = {
    id: 'fixture-call',
    state: 'connecting',
    callGeneration: '3',
    failure: null,
  }
  const unexpected = async (): Promise<never> => {
    events.push('unexpected')
    throw new Error('No media was offered')
  }
  const api: EmployeeVoiceApi = {
    readiness: async () => {
      events.push('readiness')
      if (mode === 'wait')
        await new Promise<void>((resolve) => {
          finishReadiness = resolve
        })
      return { status: mode === 'unavailable' ? 'unavailable' : 'ready' }
    },
    start: async (input) => {
      events.push(
        'start:' + input.sessionId + ':' + ('roleId' in input ? input.roleId : input.target),
      )
      return call
    },
    read: async () => {
      events.push('read')
      return null
    },
    end: async () => {
      events.push('end')
      if (mode === 'retry-end' && ++attempts === 1) throw new Error('Close receipt unavailable')
      return { call: null }
    },
    interrupt: unexpected,
    muted: unexpected,
    media: unexpected,
    ready: unexpected,
    closed: unexpected,
    turn: unexpected,
    playback: unexpected,
    audio: unexpected,
  }
  renderReview(
    <EmployeeVoiceCall
      key={number}
      target={target}
      sessionId="original-dialogue"
      api={api}
      openConversation={(id) => events.push('open:' + id)}
      dismiss={() => {
        events.push('dismiss')
        renderReview(null)
      }}
    />,
  )
}
Object.assign(globalThis, {
  voiceCallFixture: { show, events, resolve: () => finishReadiness?.() },
})
