import { useLayoutEffect, useRef, useState } from 'react'
import { Mic, Square, X } from 'lucide-react'
import { voiceSeconds, voiceSelectionHeader, type RecognitionProvider } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { readDraft, saveDraft } from '../conversation/drafts.ts'
import { teamRequest } from '../teams-client.ts'
import { openVoiceMicrophone, encodeVoiceWav, type VoiceMicrophone } from './microphone.ts'
import css from './AssistantVoiceMessage.module.css'

const labels = {
  voice: ['语音输入', '語音輸入', 'Voice input'],
  start: ['开始录音', '開始錄音', 'Start recording'],
  stop: ['完成录音', '完成錄音', 'Finish recording'],
  cancel: ['取消', '取消', 'Cancel'],
  idle: [
    '留言将添加到原会话草稿，由你核对后发送。',
    '留言將加入原對話草稿，由你核對後傳送。',
    'Voice messages go into your original draft for you to review and send.',
  ],
  preparing: ['正在检查语音服务…', '正在檢查語音服務…', 'Checking speech recognition…'],
  recording: ['正在录音，最多 15 秒', '正在錄音，最多 15 秒', 'Recording, up to 15 seconds'],
  transcribing: ['正在转写…', '正在轉寫…', 'Transcribing…'],
  saved: [
    '已添加到原会话草稿，请核对后发送。',
    '已加入原對話草稿，請核對後傳送。',
    'Added to your original draft. Review and send when ready.',
  ],
  cancelled: [
    '已取消录音，原草稿保留。',
    '已取消錄音，原草稿保留。',
    'Recording cancelled. Your draft is preserved.',
  ],
  empty: [
    '未识别到语音，请重新录音。',
    '未辨識到語音，請重新錄音。',
    'No speech detected. Try recording again.',
  ],
  missing: [
    '请先在本部署的助手 Node 准备本地语音模型。你可以继续打字。',
    '請先在此部署的助手 Node 準備本地語音模型。你可以繼續打字。',
    'Prepare the local speech model on this deployment’s assistant Node. You can keep typing.',
  ],
  changed: [
    '识别来源或凭据已更改，原草稿已保留。请重新开始录音。',
    '識別來源或憑據已變更，原草稿已保留。請重新開始錄音。',
    'The recognition source or credential changed. Your draft was preserved. Start a new recording.',
  ],
  cloud: [
    '本次录音使用 MiniMax 云端识别。',
    '本次錄音使用 MiniMax 雲端識別。',
    'This recording uses MiniMax cloud recognition.',
  ],
  failed: [
    '语音识别暂不可用，原草稿保留。请重试或继续打字。',
    '語音辨識暫不可用，原草稿保留。請重試或繼續打字。',
    'Speech recognition is unavailable. Your draft is preserved. Retry or keep typing.',
  ],
  denied: [
    '未取得麦克风权限，请允许后重试。',
    '未取得麥克風權限，請允許後重試。',
    'Allow microphone access and try again.',
  ],
  secure: [
    '使用麦克风需要 HTTPS 或本机 localhost 地址。你可以继续打字。',
    '使用麥克風需要 HTTPS 或本機 localhost 位址。你可以繼續打字。',
    'Open the workbench through HTTPS or localhost to use the microphone. You can keep typing.',
  ],
  busy: [
    '另一处正在录音，请先结束或取消。',
    '另一處正在錄音，請先結束或取消。',
    'Finish or cancel the other recording first.',
  ],
} as const
type Phase = 'idle' | 'preparing' | 'recording' | 'transcribing' | 'saved' | 'empty' | 'cancelled'
interface Recording {
  controller: AbortController
  mic?: VoiceMicrophone
  timer?: ReturnType<typeof setTimeout>
  parts: Float32Array[]
  finish?: () => Promise<void>
}
let active: Recording | undefined
function release(r: Recording) {
  r.controller.abort()
  if (active === r) active = undefined
  clearTimeout(r.timer)
  for (const part of r.parts) part.fill(0)
  r.parts.length = 0
  void r.mic?.close().catch(() => {})
}

/** The companion writes to its primary conversation. Each composer captures its own conversation at start. */
export function AssistantVoiceMessage({
  scope,
  conversation,
  compact = false,
}: {
  scope: string
  conversation?: string
  compact?: boolean
}) {
  const { locale } = useI18n(),
    language = locale === 'zh-CN' ? 0 : locale.startsWith('zh') ? 1 : 2
  const label = (key: keyof typeof labels) => labels[key][language]
  const current = useRef<Recording | undefined>(undefined)
  const [state, setState] = useState<Phase>('idle'),
    [error, setError] = useState<keyof typeof labels>()
  const [open, setOpen] = useState(!compact)
  useLayoutEffect(
    () => () => {
      if (current.current) release(current.current)
      current.current = undefined
    },
    [scope, conversation],
  )
  const cancel = () => {
    if (current.current) release(current.current)
    current.current = undefined
    setError(undefined)
    setState('cancelled')
  }
  const [cloud, setCloud] = useState(false)
  const start = async () => {
    if (active) {
      setError('busy')
      return
    }
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError('secure')
      return
    }
    const r: Recording = { controller: new AbortController(), parts: [] }
    active = current.current = r
    const signal = r.controller.signal,
      live = () => current.current === r && !signal.aborted
    setCloud(false)
    setState('preparing')
    setError(undefined)
    const finish = (phase: Phase, problem?: keyof typeof labels) => {
      if (!live()) return
      current.current = undefined
      release(r)
      setState(phase)
      setError(problem)
    }
    try {
      const id =
        conversation ??
        (await teamRequest<{ id: string }>('/conversations/assistant', 'POST', {}, signal)).id
      const path = '/conversations/' + encodeURIComponent(id) + '/voice'
      const status = await teamRequest<{
        ready: boolean
        selection: string
        provider: RecognitionProvider
      }>(path + '?capture=1', 'GET', undefined, signal)
      if (!live()) return
      if (!status.ready) {
        finish('idle', 'missing')
        return
      }
      setCloud(status.provider === 'minimax')
      let rate = 0,
        samples = 0
      const complete = async () => {
        if (!r.finish || !live()) return
        delete r.finish
        clearTimeout(r.timer)
        try {
          await r.mic?.close()
          if (!live()) return
          if (!samples) {
            finish('empty')
            return
          }
          setState('transcribing')
          const bytes = encodeVoiceWav(r.parts, rate)
          for (const part of r.parts) part.fill(0)
          r.parts.length = 0
          try {
            const response = await fetch(path, {
              method: 'POST',
              headers: { 'content-type': 'audio/wav', [voiceSelectionHeader]: status.selection },
              credentials: 'same-origin',
              cache: 'no-store',
              signal,
              body: bytes.buffer as ArrayBuffer,
            })
            const result = await response.json()
            if (!live()) return
            if (!response.ok || result.conversationId !== id || typeof result.text !== 'string') {
              finish(
                'idle',
                result.error === 'speech_selection_changed'
                  ? 'changed'
                  : result.error === 'speech_unprepared'
                    ? 'missing'
                    : 'failed',
              )
              return
            }
            if (!result.text.trim()) {
              finish('empty')
              return
            }
            const draft = readDraft(scope, id, 'full')
            saveDraft(
              scope,
              id,
              'full',
              draft + (draft && !/\s$/u.test(draft) ? '\n' : '') + result.text.trim(),
            )
            finish('saved')
          } finally {
            bytes.fill(0)
          }
        } catch {
          finish('idle', 'failed')
        }
      }
      r.finish = complete
      const mic = await openVoiceMicrophone(
        (part, sampleRate) => {
          if (!r.finish || !live()) return
          rate = sampleRate
          const piece = part.subarray(0, Math.max(0, Math.floor(rate * voiceSeconds) - samples))
          if (piece.length) {
            r.parts.push(piece)
            samples += piece.length
          }
          if (samples >= rate * voiceSeconds) void complete()
        },
        { signal, onEnded: () => finish('idle', 'failed') },
      )
      if (!live()) {
        await mic.close()
        return
      }
      r.mic = mic
      setState('recording')
      r.timer = setTimeout(() => void complete(), voiceSeconds * 1000)
    } catch (cause) {
      finish(
        'idle',
        cause instanceof DOMException && cause.name === 'NotAllowedError' ? 'denied' : 'failed',
      )
    }
  }
  const busy = ['preparing', 'recording', 'transcribing'].includes(state)
  return (
    <>
      {compact && (
        <button
          type="button"
          className={css.toggle}
          aria-label={label('voice')}
          title={label('voice')}
          aria-expanded={open}
          onClick={() => {
            if (open) cancel()
            setOpen(!open)
          }}
        >
          <Mic size={16} />
        </button>
      )}
      {open && (
        <div className={css.message} role="group" aria-label={label('voice')}>
          <p role="status">{label(state)}</p>
          {cloud && (state === 'recording' || state === 'transcribing') && <p>{label('cloud')}</p>}
          {error && <p role="alert">{label(error)}</p>}
          <div>
            {state === 'recording' ? (
              <button type="button" onClick={() => void current.current?.finish?.()}>
                <Square size={14} />
                {label('stop')}
              </button>
            ) : (
              <button type="button" disabled={busy} onClick={() => void start()}>
                <Mic size={14} />
                {label('start')}
              </button>
            )}
            {busy && (
              <button type="button" onClick={cancel}>
                <X size={14} />
                {label('cancel')}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  )
}
